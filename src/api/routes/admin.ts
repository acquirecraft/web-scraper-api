import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { db, schema } from '../../db/index.js';
import { generateApiKey, hashApiKey } from '../../utils/crypto.js';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.js';
import { eq } from 'drizzle-orm';
import { config } from '../../utils/config.js';

const createKeySchema = z.object({
  name: z.string().min(1).max(100),
  role: z.enum(['admin', 'user']).default('user'),
  rateLimitPerMinute: z.number().int().positive().default(config.defaultRateLimitPerMinute),
  rateLimitPerDay: z.number().int().positive().default(config.defaultRateLimitPerDay),
});

const updateKeySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  rateLimitPerMinute: z.number().int().positive().optional(),
  rateLimitPerDay: z.number().int().positive().optional(),
});

export async function adminRoutes(fastify: FastifyInstance): Promise<void> {
  // All admin routes require admin role
  fastify.addHook('preHandler', requireAdmin);

  // Create new API key
  fastify.post('/keys', {
    schema: {
      description: 'Create a new API key',
      tags: ['admin'],
      body: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          role: { type: 'string', enum: ['admin', 'user'] },
          rateLimitPerMinute: { type: 'number' },
          rateLimitPerDay: { type: 'number' },
        },
        required: ['name'],
      },
      response: {
        201: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            role: { type: 'string' },
            apiKey: { type: 'string', description: 'Only shown once!' },
            rateLimitPerMinute: { type: 'number' },
            rateLimitPerDay: { type: 'number' },
            createdAt: { type: 'string' },
          },
        },
      },
    },
    handler: async (request, reply) => {
      const body = createKeySchema.parse(request.body);

      const id = nanoid();
      const apiKey = generateApiKey(body.role === 'admin' ? 'sk_admin' : 'sk_live');
      const hashedKey = hashApiKey(apiKey);

      const [newKey] = await db
        .insert(schema.apiKeys)
        .values({
          id,
          name: body.name,
          hashedKey,
          role: body.role,
          rateLimitPerMinute: body.rateLimitPerMinute,
          rateLimitPerDay: body.rateLimitPerDay,
        })
        .returning();

      return reply.status(201).send({
        id: newKey.id,
        name: newKey.name,
        role: newKey.role,
        apiKey, // Only time the unhashed key is returned!
        rateLimitPerMinute: newKey.rateLimitPerMinute,
        rateLimitPerDay: newKey.rateLimitPerDay,
        createdAt: newKey.createdAt.toISOString(),
      });
    },
  });

  // List all API keys
  fastify.get('/keys', {
    schema: {
      description: 'List all API keys',
      tags: ['admin'],
      response: {
        200: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              role: { type: 'string' },
              rateLimitPerMinute: { type: 'number' },
              rateLimitPerDay: { type: 'number' },
              createdAt: { type: 'string' },
              lastUsedAt: { type: 'string', nullable: true },
            },
          },
        },
      },
    },
    handler: async () => {
      const keys = await db.select({
        id: schema.apiKeys.id,
        name: schema.apiKeys.name,
        role: schema.apiKeys.role,
        rateLimitPerMinute: schema.apiKeys.rateLimitPerMinute,
        rateLimitPerDay: schema.apiKeys.rateLimitPerDay,
        createdAt: schema.apiKeys.createdAt,
        lastUsedAt: schema.apiKeys.lastUsedAt,
      }).from(schema.apiKeys);

      return keys.map((key) => ({
        ...key,
        createdAt: key.createdAt.toISOString(),
        lastUsedAt: key.lastUsedAt?.toISOString() || null,
      }));
    },
  });

  // Get single API key
  fastify.get('/keys/:id', {
    schema: {
      description: 'Get a single API key',
      tags: ['admin'],
      params: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };

      const [key] = await db
        .select({
          id: schema.apiKeys.id,
          name: schema.apiKeys.name,
          role: schema.apiKeys.role,
          rateLimitPerMinute: schema.apiKeys.rateLimitPerMinute,
          rateLimitPerDay: schema.apiKeys.rateLimitPerDay,
          createdAt: schema.apiKeys.createdAt,
          lastUsedAt: schema.apiKeys.lastUsedAt,
        })
        .from(schema.apiKeys)
        .where(eq(schema.apiKeys.id, id))
        .limit(1);

      if (!key) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'API key not found',
        });
      }

      return {
        ...key,
        createdAt: key.createdAt.toISOString(),
        lastUsedAt: key.lastUsedAt?.toISOString() || null,
      };
    },
  });

  // Update API key
  fastify.patch('/keys/:id', {
    schema: {
      description: 'Update an API key',
      tags: ['admin'],
      params: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = updateKeySchema.parse(request.body);
      const authRequest = request as AuthenticatedRequest;

      // Prevent self-modification of admin status
      if (authRequest.apiKey.id === id) {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'Cannot modify your own API key',
        });
      }

      const [updatedKey] = await db
        .update(schema.apiKeys)
        .set(body)
        .where(eq(schema.apiKeys.id, id))
        .returning();

      if (!updatedKey) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'API key not found',
        });
      }

      return {
        id: updatedKey.id,
        name: updatedKey.name,
        role: updatedKey.role,
        rateLimitPerMinute: updatedKey.rateLimitPerMinute,
        rateLimitPerDay: updatedKey.rateLimitPerDay,
        createdAt: updatedKey.createdAt.toISOString(),
        lastUsedAt: updatedKey.lastUsedAt?.toISOString() || null,
      };
    },
  });

  // Delete API key
  fastify.delete('/keys/:id', {
    schema: {
      description: 'Delete an API key',
      tags: ['admin'],
      params: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };
      const authRequest = request as AuthenticatedRequest;

      // Prevent self-deletion
      if (authRequest.apiKey.id === id) {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'Cannot delete your own API key',
        });
      }

      const deleted = await db
        .delete(schema.apiKeys)
        .where(eq(schema.apiKeys.id, id))
        .returning();

      if (deleted.length === 0) {
        return reply.status(404).send({
          error: 'Not Found',
          message: 'API key not found',
        });
      }

      return reply.status(204).send();
    },
  });
}
