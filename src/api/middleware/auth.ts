import { FastifyRequest, FastifyReply } from 'fastify';
import { db, schema } from '../../db/index.js';
import { hashApiKey } from '../../utils/crypto.js';
import { eq } from 'drizzle-orm';

export interface AuthenticatedRequest extends FastifyRequest {
  apiKey: typeof schema.apiKeys.$inferSelect;
}

export async function authMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const authHeader = request.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    reply.status(401).send({
      error: 'Unauthorized',
      message: 'Missing or invalid Authorization header. Use: Bearer <api_key>',
    });
    return;
  }

  const apiKey = authHeader.substring(7); // Remove 'Bearer ' prefix
  const hashedKey = hashApiKey(apiKey);

  const [keyRecord] = await db
    .select()
    .from(schema.apiKeys)
    .where(eq(schema.apiKeys.hashedKey, hashedKey))
    .limit(1);

  if (!keyRecord) {
    reply.status(401).send({
      error: 'Unauthorized',
      message: 'Invalid API key',
    });
    return;
  }

  // Update last used timestamp
  await db
    .update(schema.apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(schema.apiKeys.id, keyRecord.id));

  // Attach key info to request
  (request as AuthenticatedRequest).apiKey = keyRecord;
}

export function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
  done: () => void
): void {
  const authRequest = request as AuthenticatedRequest;

  if (!authRequest.apiKey || authRequest.apiKey.role !== 'admin') {
    reply.status(403).send({
      error: 'Forbidden',
      message: 'Admin access required',
    });
    return;
  }

  done();
}
