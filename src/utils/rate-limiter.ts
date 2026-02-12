import { Redis } from 'ioredis';
import { FastifyRequest, FastifyReply } from 'fastify';
import { AuthenticatedRequest } from '../api/middleware/auth.js';
import { config } from './config.js';
import { logger } from './logger.js';

let redis: Redis | null = null;
let redisAvailable = false;

/**
 * In-memory rate limiting fallback
 * Used when Redis is unavailable to maintain basic rate limiting protection
 */
interface InMemoryRateLimitEntry {
  minuteCount: number;
  minuteWindow: number;
  dayCount: number;
  dayWindow: number;
}

const inMemoryLimits: Map<string, InMemoryRateLimitEntry> = new Map();

// Cleanup old entries every 5 minutes to prevent memory leaks
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
let cleanupInterval: NodeJS.Timeout | null = null;

function startInMemoryCleanup(): void {
  if (cleanupInterval) return;

  cleanupInterval = setInterval(() => {
    const now = Date.now();
    const currentMinuteWindow = Math.floor(now / 60000);
    const currentDayWindow = Math.floor(now / 86400000);

    for (const [key, entry] of inMemoryLimits.entries()) {
      // Remove entries from old time windows
      if (entry.minuteWindow < currentMinuteWindow - 1 && entry.dayWindow < currentDayWindow) {
        inMemoryLimits.delete(key);
      }
    }

    logger.debug({ entriesCount: inMemoryLimits.size }, 'In-memory rate limiter cleanup');
  }, CLEANUP_INTERVAL_MS);
}

function checkInMemoryRateLimit(
  keyId: string,
  limitPerMinute: number,
  limitPerDay: number
): RateLimitResult {
  const now = Date.now();
  const currentMinuteWindow = Math.floor(now / 60000);
  const currentDayWindow = Math.floor(now / 86400000);

  let entry = inMemoryLimits.get(keyId);

  if (!entry) {
    entry = {
      minuteCount: 0,
      minuteWindow: currentMinuteWindow,
      dayCount: 0,
      dayWindow: currentDayWindow,
    };
    inMemoryLimits.set(keyId, entry);
  }

  // Reset counters if we're in a new time window
  if (entry.minuteWindow !== currentMinuteWindow) {
    entry.minuteCount = 0;
    entry.minuteWindow = currentMinuteWindow;
  }

  if (entry.dayWindow !== currentDayWindow) {
    entry.dayCount = 0;
    entry.dayWindow = currentDayWindow;
  }

  // Increment counters
  entry.minuteCount++;
  entry.dayCount++;

  const minuteRemaining = Math.max(0, limitPerMinute - entry.minuteCount);
  const dayRemaining = Math.max(0, limitPerDay - entry.dayCount);

  if (entry.minuteCount > limitPerMinute) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: (currentMinuteWindow + 1) * 60000,
      limit: limitPerMinute,
    };
  }

  if (entry.dayCount > limitPerDay) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: (currentDayWindow + 1) * 86400000,
      limit: limitPerDay,
    };
  }

  return {
    allowed: true,
    remaining: Math.min(minuteRemaining, dayRemaining),
    resetAt: (currentMinuteWindow + 1) * 60000,
    limit: limitPerMinute,
  };
}

export function initRateLimiter(): Redis {
  if (!redis) {
    redis = new Redis(config.redisUrl, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });

    redis.on('connect', () => {
      redisAvailable = true;
      logger.info('Redis rate limiter connected');
    });

    redis.on('error', (err) => {
      if (redisAvailable) {
        logger.warn({ err }, 'Redis rate limiter error, falling back to in-memory');
        redisAvailable = false;
      }
    });

    redis.on('close', () => {
      redisAvailable = false;
      logger.warn('Redis connection closed, using in-memory rate limiting');
    });

    redis.on('reconnecting', () => {
      logger.info('Redis reconnecting...');
    });
  }

  // Start in-memory cleanup
  startInMemoryCleanup();

  return redis;
}

export function getRateLimiter(): Redis | null {
  return redis;
}

export function isRedisAvailable(): boolean {
  return redisAvailable;
}

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  limit: number;
}

export async function checkRateLimit(
  keyId: string,
  limitPerMinute: number,
  limitPerDay: number
): Promise<RateLimitResult> {
  // If Redis is not initialized or not available, use in-memory fallback
  if (!redis || !redisAvailable) {
    logger.debug({ keyId }, 'Using in-memory rate limiting (Redis unavailable)');
    return checkInMemoryRateLimit(keyId, limitPerMinute, limitPerDay);
  }

  const now = Date.now();
  const minuteKey = `ratelimit:${keyId}:minute:${Math.floor(now / 60000)}`;
  const dayKey = `ratelimit:${keyId}:day:${Math.floor(now / 86400000)}`;

  try {
    const [minuteCount, dayCount] = await Promise.all([
      redis.incr(minuteKey),
      redis.incr(dayKey),
    ]);

    // Set expiry on first increment
    if (minuteCount === 1) {
      await redis.expire(minuteKey, 60);
    }
    if (dayCount === 1) {
      await redis.expire(dayKey, 86400);
    }

    const minuteRemaining = Math.max(0, limitPerMinute - minuteCount);
    const dayRemaining = Math.max(0, limitPerDay - dayCount);

    if (minuteCount > limitPerMinute) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: Math.ceil(now / 60000) * 60000,
        limit: limitPerMinute,
      };
    }

    if (dayCount > limitPerDay) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: Math.ceil(now / 86400000) * 86400000,
        limit: limitPerDay,
      };
    }

    return {
      allowed: true,
      remaining: Math.min(minuteRemaining, dayRemaining),
      resetAt: Math.ceil(now / 60000) * 60000,
      limit: limitPerMinute,
    };
  } catch (error) {
    // On Redis error, fall back to in-memory rate limiting
    logger.warn({ err: error }, 'Redis rate limit check failed, using in-memory fallback');
    redisAvailable = false;
    return checkInMemoryRateLimit(keyId, limitPerMinute, limitPerDay);
  }
}

export async function rateLimitMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const authRequest = request as AuthenticatedRequest;

  if (!authRequest.apiKey) {
    return; // Auth middleware should have already rejected
  }

  const result = await checkRateLimit(
    authRequest.apiKey.id,
    authRequest.apiKey.rateLimitPerMinute,
    authRequest.apiKey.rateLimitPerDay
  );

  // Set rate limit headers
  reply.header('X-RateLimit-Limit', result.limit);
  reply.header('X-RateLimit-Remaining', result.remaining);
  reply.header('X-RateLimit-Reset', result.resetAt);

  if (!result.allowed) {
    reply.status(429).send({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded',
      retryAfter: Math.ceil((result.resetAt - Date.now()) / 1000),
    });
  }
}

/**
 * Cleanup function for graceful shutdown
 */
export function stopRateLimiter(): void {
  if (cleanupInterval) {
    clearInterval(cleanupInterval);
    cleanupInterval = null;
  }
  inMemoryLimits.clear();
}
