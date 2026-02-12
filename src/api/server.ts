import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { registerSwagger } from './plugins/swagger.js';
import { authMiddleware } from './middleware/auth.js';
import { rateLimitMiddleware } from '../utils/rate-limiter.js';
import { adminRoutes } from './routes/admin.js';
import { scrapeRoutes } from './routes/scrape.js';
import { jobsRoutes } from './routes/jobs.js';
import { schemasRoutes } from './routes/schemas.js';
import { logger } from '../utils/logger.js';
import { config } from '../utils/config.js';

export async function createServer(): Promise<FastifyInstance> {
  const fastify = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info',
      transport: process.env.NODE_ENV !== 'production'
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
    },
  });

  // Register plugins
  await fastify.register(cors, {
    origin: false, // Disable CORS by default (API-only use)
  });

  await fastify.register(helmet, {
    // Disable HSTS for local development (no TLS)
    hsts: false,
    // Enable CSP for Swagger UI with necessary permissions
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
      },
    },
  });

  await registerSwagger(fastify);

  // Health check (no auth required)
  fastify.get('/health', {
    schema: {
      description: 'Health check endpoint',
      tags: ['health'],
      response: {
        200: {
          type: 'object',
          properties: {
            status: { type: 'string' },
            timestamp: { type: 'string' },
          },
        },
      },
    },
    handler: async () => ({
      status: 'ok',
      timestamp: new Date().toISOString(),
    }),
  });

  // Protected routes
  fastify.register(async (protectedRoutes) => {
    // Apply auth and rate limiting to all routes in this scope
    protectedRoutes.addHook('preHandler', authMiddleware);
    protectedRoutes.addHook('preHandler', rateLimitMiddleware);

    // Register route handlers
    await protectedRoutes.register(adminRoutes, { prefix: '/admin' });
    await protectedRoutes.register(scrapeRoutes, { prefix: '/scrape' });
    await protectedRoutes.register(jobsRoutes, { prefix: '/jobs' });
    await protectedRoutes.register(schemasRoutes, { prefix: '/schemas' });
  });

  // Error handler with production-safe error messages
  fastify.setErrorHandler((error: Error & { statusCode?: number; issues?: unknown[] }, request, reply) => {
    // Always log full error details server-side
    logger.error({ err: error, url: request.url }, 'Request error');

    const isProduction = process.env.NODE_ENV === 'production';
    const statusCode = error.statusCode || 500;

    // Zod validation errors - safe to expose validation details
    if (error.name === 'ZodError' && 'issues' in error) {
      return reply.status(400).send({
        error: 'Validation Error',
        message: 'Invalid request data',
        details: error.issues,
      });
    }

    // In production, only expose minimal error information for 5xx errors
    if (isProduction && statusCode >= 500) {
      return reply.status(statusCode).send({
        error: 'Internal Server Error',
        message: 'An unexpected error occurred. Please try again later.',
        // Include a request ID if available for support purposes
        requestId: request.id,
      });
    }

    // For 4xx errors or in development, provide more details
    return reply.status(statusCode).send({
      error: error.name || 'Error',
      message: isProduction
        ? getClientSafeErrorMessage(error, statusCode)
        : error.message || 'An unexpected error occurred',
    });
  });

  return fastify;
}

/**
 * Get a client-safe error message that doesn't leak sensitive information
 */
function getClientSafeErrorMessage(error: Error, statusCode: number): string {
  // Map common status codes to user-friendly messages
  const safeMessages: Record<number, string> = {
    400: 'The request was invalid or malformed.',
    401: 'Authentication is required to access this resource.',
    403: 'You do not have permission to access this resource.',
    404: 'The requested resource was not found.',
    405: 'This HTTP method is not allowed for this endpoint.',
    409: 'The request conflicts with the current state of the resource.',
    429: 'Too many requests. Please slow down and try again later.',
    500: 'An internal server error occurred.',
    502: 'The server received an invalid response from an upstream server.',
    503: 'The service is temporarily unavailable.',
    504: 'The server did not receive a timely response from an upstream server.',
  };

  return safeMessages[statusCode] || error.message || 'An error occurred.';
}
