import { Queue, Worker, Job } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

let connection: Redis | null = null;
let scrapeQueue: Queue | null = null;

export function getConnection(): Redis {
  if (!connection) {
    connection = new Redis(config.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    connection.on('error', (err: Error) => {
      logger.error({ err }, 'Redis connection error');
    });

    connection.on('connect', () => {
      logger.info('Connected to Redis');
    });
  }

  return connection;
}

export function getScrapeQueue(): Queue {
  if (!scrapeQueue) {
    scrapeQueue = new Queue('scrape', {
      connection: getConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: {
          count: 1000,
          age: 24 * 3600, // Keep completed jobs for 24 hours
        },
        removeOnFail: {
          count: 5000,
          age: 7 * 24 * 3600, // Keep failed jobs for 7 days
        },
      },
    });
  }

  return scrapeQueue;
}

export async function closeConnections(): Promise<void> {
  if (scrapeQueue) {
    await scrapeQueue.close();
    scrapeQueue = null;
  }

  if (connection) {
    await connection.quit();
    connection = null;
  }
}
