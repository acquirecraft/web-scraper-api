import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { eq, and } from 'drizzle-orm';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { db, schema } from '../../db/index.js';
import { runScrapeJob } from '../../scraper/crawler.js';
import { addScrapeJob } from '../../queue/producer.js';
import { validateUrls, validateWebhookUrl } from '../../utils/url-validator.js';

// Request validation schemas
const selectorSchema = z.record(z.string(), z.string());

const paginationSchema = z.object({
  type: z.enum(['click', 'url', 'infinite-scroll']),
  selector: z.string().optional(),
  urlPattern: z.string().optional(),
  maxPages: z.number().int().positive().default(10),
});

const llmExtractSchema = z.object({
  prompt: z.string(),
  schema: z.record(z.string(), z.string()),
  model: z.string().optional(),
});

const scrapeRequestSchema = z.object({
  url: z.string().url().optional(),
  urls: z.array(z.string().url()).optional(),
  selectors: selectorSchema.optional(),
  llmExtract: llmExtractSchema.optional(),
  schema: z.string().optional(), // Reference to saved schema
  mode: z.enum(['sync', 'async']).default('sync'),
  renderJs: z.boolean().optional(),
  waitFor: z.string().optional(),
  pagination: paginationSchema.optional(),
  useProxy: z.boolean().default(false),
  webhook: z.string().url().optional(),
}).refine(
  (data) => data.url || (data.urls && data.urls.length > 0),
  { message: 'Either url or urls must be provided' }
).refine(
  (data) => data.selectors || data.llmExtract || data.schema,
  { message: 'Either selectors, llmExtract, or schema must be provided' }
);

export type ScrapeRequest = z.infer<typeof scrapeRequestSchema>;

export async function scrapeRoutes(fastify: FastifyInstance): Promise<void> {
  // Main scrape endpoint
  fastify.post('/', {
    schema: {
      description: 'Scrape a URL or multiple URLs',
      tags: ['scrape'],
      body: {
        type: 'object',
        properties: {
          url: { type: 'string', format: 'uri' },
          urls: { type: 'array', items: { type: 'string', format: 'uri' } },
          selectors: { type: 'object', additionalProperties: { type: 'string' } },
          llmExtract: {
            type: 'object',
            properties: {
              prompt: { type: 'string' },
              schema: { type: 'object' },
              model: { type: 'string' },
            },
          },
          schema: { type: 'string', description: 'Name of saved extraction schema' },
          mode: { type: 'string', enum: ['sync', 'async'], default: 'sync' },
          renderJs: { type: 'boolean' },
          waitFor: { type: 'string', description: 'CSS selector to wait for' },
          pagination: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['click', 'url', 'infinite-scroll'] },
              selector: { type: 'string' },
              urlPattern: { type: 'string' },
              maxPages: { type: 'number', default: 10 },
            },
          },
          useProxy: { type: 'boolean', default: false },
          webhook: { type: 'string', format: 'uri' },
        },
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const body = scrapeRequestSchema.parse(request.body);

      // SSRF Protection: Validate all URLs before processing
      const urlsToValidate = body.urls || (body.url ? [body.url] : []);
      const urlValidation = await validateUrls(urlsToValidate);
      if (!urlValidation.valid) {
        return reply.status(400).send({
          error: 'URL Validation Failed',
          message: 'One or more URLs are not allowed',
          details: urlValidation.errors,
        });
      }

      // Validate webhook URL if provided
      if (body.webhook) {
        const webhookValidation = await validateWebhookUrl(body.webhook);
        if (!webhookValidation.valid) {
          return reply.status(400).send({
            error: 'Webhook URL Validation Failed',
            message: webhookValidation.error,
          });
        }
      }

      // If schema name is provided, fetch it
      let selectors = body.selectors;
      let llmExtract = body.llmExtract;
      if (body.schema && !selectors) {
        const [savedSchema] = await db
          .select()
          .from(schema.schemas)
          .where(
            and(
              eq(schema.schemas.apiKeyId, authRequest.apiKey.id),
              eq(schema.schemas.name, body.schema)
            )
          )
          .limit(1);

        if (!savedSchema) {
          return reply.status(404).send({
            error: 'Not Found',
            message: `Schema "${body.schema}" not found`,
          });
        }

        const config = savedSchema.config as {
          selectors?: Record<string, string>;
          llmExtract?: { prompt: string; schema: Record<string, string>; model?: string };
        };
        selectors = config.selectors;
        if (!llmExtract && config.llmExtract) {
          llmExtract = config.llmExtract;
        }
      }

      // Create job record
      const jobId = nanoid();
      const urls = body.urls || (body.url ? [body.url] : []);

      // Sync mode: run immediately for single URL, small jobs
      if (body.mode === 'sync' && urls.length === 1 && !body.pagination) {
        try {
          const result = await runScrapeJob({
            urls,
            selectors,
            llmExtract,
            renderJs: body.renderJs,
            waitFor: body.waitFor,
            useProxy: body.useProxy,
          });

          // Save job record
          await db.insert(schema.jobs).values({
            id: jobId,
            apiKeyId: authRequest.apiKey.id,
            status: 'completed',
            input: body,
            result,
            pagesScraped: 1,
            startedAt: new Date(),
            completedAt: new Date(),
          });

          return {
            jobId,
            status: 'completed',
            data: result,
          };
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error';

          await db.insert(schema.jobs).values({
            id: jobId,
            apiKeyId: authRequest.apiKey.id,
            status: 'failed',
            input: body,
            error: errorMessage,
            startedAt: new Date(),
            completedAt: new Date(),
          });

          return reply.status(500).send({
            jobId,
            status: 'failed',
            error: errorMessage,
          });
        }
      }

      // Async mode: queue the job
      await db.insert(schema.jobs).values({
        id: jobId,
        apiKeyId: authRequest.apiKey.id,
        status: 'pending',
        input: body,
      });

      await addScrapeJob({
        jobId,
        urls,
        selectors,
        llmExtract,
        renderJs: body.renderJs,
        waitFor: body.waitFor,
        pagination: body.pagination,
        useProxy: body.useProxy,
        webhook: body.webhook,
      });

      return reply.status(202).send({
        jobId,
        status: 'pending',
        message: 'Job queued for processing',
        statusUrl: `/jobs/${jobId}`,
      });
    },
  });
}
