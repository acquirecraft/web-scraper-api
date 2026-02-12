import { getScrapeQueue } from './connection.js';
import { logger } from '../utils/logger.js';

export interface ScrapeJobData {
  jobId: string;
  urls: string[];
  selectors?: Record<string, string>;
  llmExtract?: {
    prompt: string;
    schema: Record<string, string>;
    model?: string;
  };
  renderJs?: boolean;
  waitFor?: string;
  pagination?: {
    type: 'click' | 'url' | 'infinite-scroll';
    selector?: string;
    urlPattern?: string;
    maxPages: number;
  };
  useProxy: boolean;
  webhook?: string;
}

export async function addScrapeJob(data: ScrapeJobData): Promise<string> {
  const queue = getScrapeQueue();

  const job = await queue.add('scrape', data, {
    jobId: data.jobId,
  });

  logger.info({ jobId: data.jobId, urls: data.urls.length }, 'Scrape job queued');

  return job.id || data.jobId;
}

export async function cancelScrapeJob(jobId: string): Promise<boolean> {
  const queue = getScrapeQueue();

  const job = await queue.getJob(jobId);

  if (!job) {
    return false;
  }

  // Try to remove the job if it's still waiting
  const state = await job.getState();

  if (state === 'waiting' || state === 'delayed') {
    await job.remove();
    logger.info({ jobId }, 'Scrape job removed from queue');
    return true;
  }

  // If the job is active, we can't remove it but we can mark it for cancellation
  // The worker will check for this flag
  if (state === 'active') {
    await job.updateData({ ...job.data, cancelled: true });
    logger.info({ jobId }, 'Scrape job marked for cancellation');
    return true;
  }

  return false;
}

export async function getJobStatus(jobId: string): Promise<{
  state: string;
  progress: number;
  data: unknown;
} | null> {
  const queue = getScrapeQueue();
  const job = await queue.getJob(jobId);

  if (!job) {
    return null;
  }

  return {
    state: await job.getState(),
    progress: job.progress as number || 0,
    data: job.data,
  };
}
