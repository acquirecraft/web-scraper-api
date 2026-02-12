import { Worker, Job } from 'bullmq';
import { getConnection } from './connection.js';
import { ScrapeJobData } from './producer.js';
import { runScrapeJob } from '../scraper/crawler.js';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { logger } from '../utils/logger.js';
import { config } from '../utils/config.js';
import { validateWebhookUrl } from '../utils/url-validator.js';

let worker: Worker | null = null;

async function processJob(job: Job<ScrapeJobData>): Promise<unknown> {
  const { jobId, urls, selectors, llmExtract, renderJs, waitFor, pagination, useProxy, webhook } = job.data;

  logger.info({ jobId, urls: urls.length }, 'Processing scrape job');

  // Update job status to running
  await db
    .update(schema.jobs)
    .set({ status: 'running', startedAt: new Date() })
    .where(eq(schema.jobs.id, jobId));

  try {
    // Check for cancellation
    if ((job.data as ScrapeJobData & { cancelled?: boolean }).cancelled) {
      throw new Error('Job cancelled');
    }

    const result = await runScrapeJob({
      urls,
      selectors,
      llmExtract,
      renderJs,
      waitFor,
      pagination,
      useProxy,
      onProgress: async (progress: number, pagesScraped: number) => {
        await job.updateProgress(progress);
        await db
          .update(schema.jobs)
          .set({ pagesScraped })
          .where(eq(schema.jobs.id, jobId));
      },
    });

    // Update job as completed
    await db
      .update(schema.jobs)
      .set({
        status: 'completed',
        result,
        pagesScraped: Array.isArray(result) ? result.length : 1,
        completedAt: new Date(),
      })
      .where(eq(schema.jobs.id, jobId));

    // Send webhook if configured
    if (webhook) {
      await sendWebhook(webhook, {
        jobId,
        status: 'completed',
        result,
      });
    }

    logger.info({ jobId }, 'Scrape job completed');
    return result;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    // Update job as failed
    await db
      .update(schema.jobs)
      .set({
        status: 'failed',
        error: errorMessage,
        completedAt: new Date(),
      })
      .where(eq(schema.jobs.id, jobId));

    // Send webhook if configured
    if (webhook) {
      await sendWebhook(webhook, {
        jobId,
        status: 'failed',
        error: errorMessage,
      });
    }

    logger.error({ jobId, err: error }, 'Scrape job failed');
    throw error;
  }
}

async function sendWebhook(url: string, data: unknown): Promise<void> {
  // Defense in depth: validate webhook URL before sending (already validated at request time)
  const validation = await validateWebhookUrl(url);
  if (!validation.valid) {
    logger.warn({ url, reason: validation.error }, 'Webhook URL blocked by SSRF protection');
    return;
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      logger.warn({ url, status: response.status }, 'Webhook request failed');
    }
  } catch (error) {
    logger.error({ url, err: error }, 'Webhook request error');
  }
}

export function startWorker(): Worker {
  if (worker) {
    return worker;
  }

  worker = new Worker('scrape', processJob, {
    connection: getConnection(),
    concurrency: 5, // Process up to 5 jobs concurrently
    limiter: {
      max: 10,
      duration: 60000, // Max 10 jobs per minute
    },
  });

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id }, 'Job completed');
  });

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Job failed');
  });

  worker.on('error', (err) => {
    logger.error({ err }, 'Worker error');
  });

  logger.info('Scrape worker started');
  return worker;
}

export async function stopWorker(): Promise<void> {
  if (worker) {
    await worker.close();
    worker = null;
    logger.info('Scrape worker stopped');
  }
}
