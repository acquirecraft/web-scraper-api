import { FastifyInstance } from 'fastify';
import { eq, and, desc } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { cancelScrapeJob } from '../../queue/producer.js';

export async function jobsRoutes(fastify: FastifyInstance): Promise<void> {
  // List all jobs for the authenticated user
  fastify.get('/', {
    schema: {
      description: 'List all jobs',
      tags: ['jobs'],
      querystring: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['pending', 'running', 'completed', 'failed'] },
          limit: { type: 'number', default: 50 },
          offset: { type: 'number', default: 0 },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            jobs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  status: { type: 'string' },
                  pagesScraped: { type: 'number' },
                  createdAt: { type: 'string' },
                  startedAt: { type: 'string', nullable: true },
                  completedAt: { type: 'string', nullable: true },
                },
              },
            },
            total: { type: 'number' },
          },
        },
      },
    },
    handler: async (request) => {
      const authRequest = request as AuthenticatedRequest;
      const query = request.query as { status?: string; limit?: number; offset?: number };

      const limit = query.limit || 50;
      const offset = query.offset || 0;

      // Build conditions
      const conditions = [eq(schema.jobs.apiKeyId, authRequest.apiKey.id)];
      if (query.status) {
        conditions.push(eq(schema.jobs.status, query.status as 'pending' | 'running' | 'completed' | 'failed'));
      }

      const jobs = await db
        .select({
          id: schema.jobs.id,
          status: schema.jobs.status,
          pagesScraped: schema.jobs.pagesScraped,
          createdAt: schema.jobs.createdAt,
          startedAt: schema.jobs.startedAt,
          completedAt: schema.jobs.completedAt,
        })
        .from(schema.jobs)
        .where(and(...conditions))
        .orderBy(desc(schema.jobs.createdAt))
        .limit(limit)
        .offset(offset);

      // Get total count
      const [{ count }] = await db
        .select({ count: schema.jobs.id })
        .from(schema.jobs)
        .where(and(...conditions));

      return {
        jobs: jobs.map((job) => ({
          ...job,
          createdAt: job.createdAt.toISOString(),
          startedAt: job.startedAt?.toISOString() || null,
          completedAt: job.completedAt?.toISOString() || null,
        })),
        total: typeof count === 'string' ? parseInt(count, 10) : (count || 0),
      };
    },
  });

  // Get job by ID
  fastify.get('/:id', {
    schema: {
      description: 'Get job details',
      tags: ['jobs'],
      params: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const { id } = request.params as { id: string };

      const [job] = await db
        .select()
        .from(schema.jobs)
        .where(
          and(
            eq(schema.jobs.id, id),
            eq(schema.jobs.apiKeyId, authRequest.apiKey.id)
          )
        )
        .limit(1);

      if (!job) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'Job not found',
        });
      }

      return {
        id: job.id,
        status: job.status,
        input: job.input,
        result: job.result,
        error: job.error,
        pagesScraped: job.pagesScraped,
        createdAt: job.createdAt.toISOString(),
        startedAt: job.startedAt?.toISOString() || null,
        completedAt: job.completedAt?.toISOString() || null,
      };
    },
  });

  // Cancel a job
  fastify.delete('/:id', {
    schema: {
      description: 'Cancel a running job',
      tags: ['jobs'],
      params: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const { id } = request.params as { id: string };

      const [job] = await db
        .select()
        .from(schema.jobs)
        .where(
          and(
            eq(schema.jobs.id, id),
            eq(schema.jobs.apiKeyId, authRequest.apiKey.id)
          )
        )
        .limit(1);

      if (!job) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'Job not found',
        });
      }

      if (job.status === 'completed' || job.status === 'failed') {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'Job has already finished',
        });
      }

      // Cancel the job in the queue
      await cancelScrapeJob(id);

      // Update job status
      await db
        .update(schema.jobs)
        .set({
          status: 'failed',
          error: 'Cancelled by user',
          completedAt: new Date(),
        })
        .where(eq(schema.jobs.id, id));

      return reply.status(204).send();
    },
  });
}
