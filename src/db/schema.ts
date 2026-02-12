import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';

export const apiKeys = sqliteTable('api_keys', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  hashedKey: text('hashed_key').unique().notNull(),
  role: text('role', { enum: ['admin', 'user'] }).default('user').notNull(),
  rateLimitPerMinute: integer('rate_limit_per_minute').default(100).notNull(),
  rateLimitPerDay: integer('rate_limit_per_day').default(10000).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
});

export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  apiKeyId: text('api_key_id').references(() => apiKeys.id).notNull(),
  status: text('status', { enum: ['pending', 'running', 'completed', 'failed'] }).default('pending').notNull(),
  input: text('input', { mode: 'json' }).notNull(),
  result: text('result', { mode: 'json' }),
  error: text('error'),
  pagesScraped: integer('pages_scraped').default(0).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
  startedAt: integer('started_at', { mode: 'timestamp' }),
  completedAt: integer('completed_at', { mode: 'timestamp' }),
});

export const schemas = sqliteTable('schemas', {
  id: text('id').primaryKey(),
  apiKeyId: text('api_key_id').references(() => apiKeys.id).notNull(),
  name: text('name').notNull(),
  config: text('config', { mode: 'json' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
});

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type Schema = typeof schemas.$inferSelect;
export type NewSchema = typeof schemas.$inferInsert;
