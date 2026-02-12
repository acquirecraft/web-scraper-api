import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { eq, and } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { AuthenticatedRequest } from '../middleware/auth.js';

const createSchemaSchema = z.object({
  name: z.string().min(1).max(100),
  selectors: z.record(z.string(), z.string()).optional(),
  llmExtract: z.object({
    prompt: z.string(),
    schema: z.record(z.string(), z.string()),
    model: z.string().optional(),
  }).optional(),
  renderJs: z.boolean().optional(),
  waitFor: z.string().optional(),
  useProxy: z.boolean().optional(),
}).refine(
  (data) => data.selectors || data.llmExtract,
  { message: 'Either selectors or llmExtract must be provided' }
);

const updateSchemaSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  selectors: z.record(z.string(), z.string()).optional(),
  llmExtract: z.object({
    prompt: z.string(),
    schema: z.record(z.string(), z.string()),
    model: z.string().optional(),
  }).optional(),
  renderJs: z.boolean().optional(),
  waitFor: z.string().optional(),
  useProxy: z.boolean().optional(),
});

export async function schemasRoutes(fastify: FastifyInstance): Promise<void> {
  // Create a new extraction schema
  fastify.post('/', {
    schema: {
      description: 'Create a new extraction schema',
      tags: ['schemas'],
      body: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          selectors: { type: 'object', additionalProperties: { type: 'string' } },
          llmExtract: {
            type: 'object',
            properties: {
              prompt: { type: 'string' },
              schema: { type: 'object' },
              model: { type: 'string' },
            },
          },
          renderJs: { type: 'boolean' },
          waitFor: { type: 'string' },
          useProxy: { type: 'boolean' },
        },
        required: ['name'],
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const body = createSchemaSchema.parse(request.body);

      // Check for duplicate name
      const existing = await db
        .select()
        .from(schema.schemas)
        .where(
          and(
            eq(schema.schemas.apiKeyId, authRequest.apiKey.id),
            eq(schema.schemas.name, body.name)
          )
        )
        .limit(1);

      if (existing.length > 0) {
        return reply.status(409).send({
          error: 'Conflict',
          message: `Schema "${body.name}" already exists`,
        });
      }

      const id = nanoid();
      const [newSchema] = await db
        .insert(schema.schemas)
        .values({
          id,
          apiKeyId: authRequest.apiKey.id,
          name: body.name,
          config: body,
        })
        .returning();

      return reply.status(201).send({
        id: newSchema.id,
        name: newSchema.name,
        config: newSchema.config,
        createdAt: newSchema.createdAt.toISOString(),
      });
    },
  });

  // List all schemas
  fastify.get('/', {
    schema: {
      description: 'List all extraction schemas',
      tags: ['schemas'],
    },
    handler: async (request) => {
      const authRequest = request as AuthenticatedRequest;

      const schemas = await db
        .select()
        .from(schema.schemas)
        .where(eq(schema.schemas.apiKeyId, authRequest.apiKey.id));

      return schemas.map((s) => ({
        id: s.id,
        name: s.name,
        config: s.config,
        createdAt: s.createdAt.toISOString(),
      }));
    },
  });

  // Get schema by name
  fastify.get('/:name', {
    schema: {
      description: 'Get extraction schema by name',
      tags: ['schemas'],
      params: {
        type: 'object',
        properties: {
          name: { type: 'string' },
        },
        required: ['name'],
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const { name } = request.params as { name: string };

      const [schemaRecord] = await db
        .select()
        .from(schema.schemas)
        .where(
          and(
            eq(schema.schemas.apiKeyId, authRequest.apiKey.id),
            eq(schema.schemas.name, name)
          )
        )
        .limit(1);

      if (!schemaRecord) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'Schema not found',
        });
      }

      return {
        id: schemaRecord.id,
        name: schemaRecord.name,
        config: schemaRecord.config,
        createdAt: schemaRecord.createdAt.toISOString(),
      };
    },
  });

  // Update schema
  fastify.patch('/:name', {
    schema: {
      description: 'Update extraction schema',
      tags: ['schemas'],
      params: {
        type: 'object',
        properties: {
          name: { type: 'string' },
        },
        required: ['name'],
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const { name } = request.params as { name: string };
      const body = updateSchemaSchema.parse(request.body);

      const [existing] = await db
        .select()
        .from(schema.schemas)
        .where(
          and(
            eq(schema.schemas.apiKeyId, authRequest.apiKey.id),
            eq(schema.schemas.name, name)
          )
        )
        .limit(1);

      if (!existing) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'Schema not found',
        });
      }

      // If renaming, check for conflicts
      if (body.name && body.name !== name) {
        const conflict = await db
          .select()
          .from(schema.schemas)
          .where(
            and(
              eq(schema.schemas.apiKeyId, authRequest.apiKey.id),
              eq(schema.schemas.name, body.name)
            )
          )
          .limit(1);

        if (conflict.length > 0) {
          return reply.status(409).send({
            error: 'Conflict',
            message: `Schema "${body.name}" already exists`,
          });
        }
      }

      // Merge config
      const existingConfig = existing.config as Record<string, unknown>;
      const newConfig = {
        ...existingConfig,
        ...body,
        name: body.name || existing.name,
      };

      const [updated] = await db
        .update(schema.schemas)
        .set({
          name: body.name || existing.name,
          config: newConfig,
        })
        .where(eq(schema.schemas.id, existing.id))
        .returning();

      return {
        id: updated.id,
        name: updated.name,
        config: updated.config,
        createdAt: updated.createdAt.toISOString(),
      };
    },
  });

  // Delete schema
  fastify.delete('/:name', {
    schema: {
      description: 'Delete extraction schema',
      tags: ['schemas'],
      params: {
        type: 'object',
        properties: {
          name: { type: 'string' },
        },
        required: ['name'],
      },
    },
    handler: async (request, reply) => {
      const authRequest = request as AuthenticatedRequest;
      const { name } = request.params as { name: string };

      const deleted = await db
        .delete(schema.schemas)
        .where(
          and(
            eq(schema.schemas.apiKeyId, authRequest.apiKey.id),
            eq(schema.schemas.name, name)
          )
        )
        .returning();

      if (deleted.length === 0) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'Schema not found',
        });
      }

      return reply.status(204).send();
    },
  });
}
