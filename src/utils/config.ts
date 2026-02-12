import { z } from 'zod';

const configSchema = z.object({
  // Server
  port: z.coerce.number().default(3000),
  host: z.string().default('0.0.0.0'),

  // Database
  databasePath: z.string().default('./data/scraper.db'),

  // Redis
  redisUrl: z.string().default('redis://localhost:6379'),

  // Admin API Key (auto-created on startup)
  adminApiKey: z.string().optional(),

  // LLM
  openrouterApiKey: z.string().optional(),
  defaultLlmModel: z.string().default('anthropic/claude-3-haiku'),

  // Proxy
  proxyList: z.string().optional(),
  proxyServiceUrl: z.string().optional(),
  proxyServiceKey: z.string().optional(),

  // Rate Limits
  defaultRateLimitPerMinute: z.coerce.number().default(100),
  defaultRateLimitPerDay: z.coerce.number().default(10000),
});

export type Config = z.infer<typeof configSchema>;

function loadConfig(): Config {
  return configSchema.parse({
    port: process.env.PORT,
    host: process.env.HOST,
    databasePath: process.env.DATABASE_PATH,
    redisUrl: process.env.REDIS_URL,
    adminApiKey: process.env.ADMIN_API_KEY,
    openrouterApiKey: process.env.OPENROUTER_API_KEY,
    defaultLlmModel: process.env.DEFAULT_LLM_MODEL,
    proxyList: process.env.PROXY_LIST,
    proxyServiceUrl: process.env.PROXY_SERVICE_URL,
    proxyServiceKey: process.env.PROXY_SERVICE_KEY,
    defaultRateLimitPerMinute: process.env.DEFAULT_RATE_LIMIT_PER_MINUTE,
    defaultRateLimitPerDay: process.env.DEFAULT_RATE_LIMIT_PER_DAY,
  });
}

export const config = loadConfig();
