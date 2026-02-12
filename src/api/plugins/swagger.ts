import { FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';

export async function registerSwagger(fastify: FastifyInstance): Promise<void> {
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'Web Scraper API',
        description: 'Secure, self-hosted web scraper API with hybrid Playwright/Cheerio scraping',
        version: '1.0.0',
      },
      servers: [
        {
          url: 'http://localhost:3001',
          description: 'Local development',
        },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            description: 'API key authentication. Use: Bearer sk_xxx',
          },
        },
      },
      security: [{ bearerAuth: [] }],
      tags: [
        { name: 'scrape', description: 'Scraping endpoints' },
        { name: 'jobs', description: 'Job management endpoints' },
        { name: 'schemas', description: 'Extraction schema endpoints' },
        { name: 'admin', description: 'Admin endpoints (requires admin role)' },
        { name: 'health', description: 'Health check endpoints' },
      ],
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });
}
