import 'dotenv/config';
import { createServer } from './api/server.js';
import { db, schema } from './db/index.js';
import { config } from './utils/config.js';
import { logger } from './utils/logger.js';
import { hashApiKey, generateApiKey } from './utils/crypto.js';
import { initRateLimiter, getRateLimiter } from './utils/rate-limiter.js';
import { startWorker, stopWorker } from './queue/worker.js';
import { closeConnections } from './queue/connection.js';
import { startHealthChecks, stopHealthChecks } from './proxy/health.js';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';

async function ensureAdminKey(): Promise<void> {
  // Check if admin key is configured in environment
  if (!config.adminApiKey) {
    logger.warn('No ADMIN_API_KEY configured. Generate one and set it in your .env file.');
    return;
  }

  const hashedKey = hashApiKey(config.adminApiKey);

  // Check if this admin key already exists
  const [existing] = await db
    .select()
    .from(schema.apiKeys)
    .where(eq(schema.apiKeys.hashedKey, hashedKey))
    .limit(1);

  if (existing) {
    logger.info('Admin API key already registered');
    return;
  }

  // Create admin key record
  await db.insert(schema.apiKeys).values({
    id: nanoid(),
    name: 'Admin (auto-created)',
    hashedKey,
    role: 'admin',
    rateLimitPerMinute: 1000, // Higher limits for admin
    rateLimitPerDay: 100000,
  });

  logger.info('Admin API key registered from environment');
}

async function runMigrations(): Promise<void> {
  // Simple schema creation using raw SQL
  // In production, you'd use Drizzle Kit migrations
  const sqlite = (db as unknown as { $client: { exec: (sql: string) => void } }).$client;

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      hashed_key TEXT UNIQUE NOT NULL,
      role TEXT DEFAULT 'user' NOT NULL,
      rate_limit_per_minute INTEGER DEFAULT 100 NOT NULL,
      rate_limit_per_day INTEGER DEFAULT 10000 NOT NULL,
      created_at INTEGER NOT NULL,
      last_used_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      api_key_id TEXT NOT NULL REFERENCES api_keys(id),
      status TEXT DEFAULT 'pending' NOT NULL,
      input TEXT NOT NULL,
      result TEXT,
      error TEXT,
      pages_scraped INTEGER DEFAULT 0 NOT NULL,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS schemas (
      id TEXT PRIMARY KEY,
      api_key_id TEXT NOT NULL REFERENCES api_keys(id),
      name TEXT NOT NULL,
      config TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(api_key_id, name)
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_api_key_id ON jobs(api_key_id);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_schemas_api_key_id ON schemas(api_key_id);
  `);

  logger.info('Database migrations complete');
}

async function main(): Promise<void> {
  logger.info('Starting Web Scraper API...');

  // Run database migrations
  await runMigrations();

  // Ensure admin key exists
  await ensureAdminKey();

  // Initialize Redis rate limiter
  try {
    const redis = initRateLimiter();
    await redis.connect();
    logger.info('Connected to Redis');
  } catch (error) {
    logger.warn({ err: error }, 'Failed to connect to Redis. Rate limiting will be disabled.');
  }

  // Start background worker for async jobs
  try {
    startWorker();
  } catch (error) {
    logger.warn({ err: error }, 'Failed to start worker. Async jobs will not be processed.');
  }

  // Start proxy health checks if proxies are configured
  if (config.proxyList || config.proxyServiceUrl) {
    startHealthChecks(300000); // Check every 5 minutes
  }

  // Create and start the server
  const server = await createServer();

  const address = await server.listen({
    port: config.port,
    host: config.host,
  });

  logger.info(`Server listening at ${address}`);
  logger.info(`API documentation available at ${address}/docs`);

  // Graceful shutdown
  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutdown signal received');

    stopHealthChecks();
    await stopWorker();
    await closeConnections();
    await server.close();

    const redis = getRateLimiter();
    if (redis) {
      await redis.quit();
    }

    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.fatal({ err: error }, 'Failed to start server');
  process.exit(1);
});
