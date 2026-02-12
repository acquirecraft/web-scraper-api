import { createHash, randomBytes, timingSafeEqual } from 'crypto';

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateApiKey(prefix: string = 'sk'): string {
  const randomPart = randomBytes(24).toString('base64url');
  return `${prefix}_${randomPart}`;
}

/**
 * Verify an API key using constant-time comparison to prevent timing attacks
 */
export function verifyApiKey(providedKey: string, hashedKey: string): boolean {
  const providedHash = hashApiKey(providedKey);

  // Ensure both strings have the same length before comparison
  // SHA-256 hex hashes are always 64 characters
  if (providedHash.length !== hashedKey.length) {
    return false;
  }

  // Use timing-safe comparison to prevent timing attacks
  const providedBuffer = Buffer.from(providedHash, 'utf8');
  const storedBuffer = Buffer.from(hashedKey, 'utf8');

  return timingSafeEqual(providedBuffer, storedBuffer);
}
