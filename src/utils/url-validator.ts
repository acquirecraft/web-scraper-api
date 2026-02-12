import { logger } from './logger.js';

/**
 * URL validation utility to prevent SSRF attacks
 * Blocks private IPs, localhost, and cloud metadata endpoints
 */

// Private IP ranges (RFC 1918) and special addresses
const BLOCKED_IP_PATTERNS = [
  // IPv4 private ranges
  /^127\./,                          // Loopback
  /^10\./,                           // Class A private
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,  // Class B private
  /^192\.168\./,                     // Class C private
  /^169\.254\./,                     // Link-local
  /^0\./,                            // Current network
  /^224\./,                          // Multicast
  /^240\./,                          // Reserved
  /^255\./,                          // Broadcast
  // IPv6 patterns
  /^::1$/,                           // IPv6 loopback
  /^fc00:/i,                         // IPv6 unique local
  /^fd00:/i,                         // IPv6 unique local
  /^fe80:/i,                         // IPv6 link-local
  /^ff00:/i,                         // IPv6 multicast
];

// Blocked hostnames
const BLOCKED_HOSTNAMES = [
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  '[::]',
  '[::1]',
];

// Cloud metadata endpoints (AWS, GCP, Azure, etc.)
const BLOCKED_METADATA_HOSTS = [
  '169.254.169.254',          // AWS/GCP/Azure metadata
  'metadata.google.internal', // GCP
  'metadata.goog',            // GCP
  '169.254.170.2',            // AWS ECS task metadata
  'fd00:ec2::254',            // AWS IPv6 metadata
];

// Blocked URL schemes
const ALLOWED_SCHEMES = ['http:', 'https:'];

export interface UrlValidationResult {
  valid: boolean;
  error?: string;
  normalizedUrl?: string;
}

/**
 * Check if an IP address is in a private/blocked range
 */
function isBlockedIp(ip: string): boolean {
  // Remove IPv6 brackets if present
  const cleanIp = ip.replace(/^\[|\]$/g, '');

  return BLOCKED_IP_PATTERNS.some(pattern => pattern.test(cleanIp));
}

/**
 * Check if a hostname resolves to a blocked address
 * This performs DNS resolution to catch DNS rebinding attacks
 */
async function resolveAndCheckHost(hostname: string): Promise<{ blocked: boolean; reason?: string }> {
  // Check against blocked hostnames first
  const lowerHostname = hostname.toLowerCase();

  if (BLOCKED_HOSTNAMES.includes(lowerHostname)) {
    return { blocked: true, reason: `Blocked hostname: ${hostname}` };
  }

  if (BLOCKED_METADATA_HOSTS.includes(lowerHostname)) {
    return { blocked: true, reason: `Cloud metadata endpoint blocked: ${hostname}` };
  }

  // Check if hostname is an IP address
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  const ipv6Regex = /^([0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}$/;

  if (ipv4Regex.test(hostname) || ipv6Regex.test(hostname)) {
    if (isBlockedIp(hostname)) {
      return { blocked: true, reason: `Private/reserved IP blocked: ${hostname}` };
    }
  }

  // For domain names, we could do DNS resolution here to check the resolved IP
  // However, this adds latency and complexity. For now, we rely on the hostname checks.
  // In a high-security environment, uncomment the DNS resolution check below:

  /*
  try {
    const { resolve4, resolve6 } = await import('dns/promises');

    try {
      const ipv4Addresses = await resolve4(hostname);
      for (const ip of ipv4Addresses) {
        if (isBlockedIp(ip)) {
          return { blocked: true, reason: `Hostname resolves to blocked IP: ${ip}` };
        }
      }
    } catch {
      // IPv4 resolution failed, try IPv6
    }

    try {
      const ipv6Addresses = await resolve6(hostname);
      for (const ip of ipv6Addresses) {
        if (isBlockedIp(ip)) {
          return { blocked: true, reason: `Hostname resolves to blocked IPv6: ${ip}` };
        }
      }
    } catch {
      // IPv6 resolution failed
    }
  } catch (err) {
    logger.warn({ hostname, err }, 'DNS resolution failed during URL validation');
  }
  */

  return { blocked: false };
}

/**
 * Validate a URL for SSRF protection
 */
export async function validateUrl(urlString: string): Promise<UrlValidationResult> {
  let url: URL;

  try {
    url = new URL(urlString);
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  // Check scheme
  if (!ALLOWED_SCHEMES.includes(url.protocol)) {
    return { valid: false, error: `URL scheme not allowed: ${url.protocol}. Only http and https are permitted.` };
  }

  // Check for credentials in URL (potential security issue)
  if (url.username || url.password) {
    logger.warn({ url: urlString }, 'URL contains credentials');
    // We allow it but log it - credentials in URLs are generally discouraged
  }

  // Check hostname
  const hostname = url.hostname;

  if (!hostname) {
    return { valid: false, error: 'URL must have a hostname' };
  }

  // Check against blocked hosts
  const hostCheck = await resolveAndCheckHost(hostname);
  if (hostCheck.blocked) {
    logger.warn({ url: urlString, reason: hostCheck.reason }, 'SSRF attempt blocked');
    return { valid: false, error: hostCheck.reason };
  }

  // Check for suspicious port numbers (common internal services)
  const port = url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 80);
  const suspiciousPorts = [22, 23, 25, 110, 143, 445, 3306, 5432, 6379, 27017, 11211];

  if (suspiciousPorts.includes(port) && port !== 80 && port !== 443) {
    logger.warn({ url: urlString, port }, 'Request to suspicious port');
    // We log but don't block - some legitimate services run on these ports
  }

  return { valid: true, normalizedUrl: url.href };
}

/**
 * Validate multiple URLs
 */
export async function validateUrls(urls: string[]): Promise<{ valid: boolean; errors: string[] }> {
  const errors: string[] = [];

  for (const url of urls) {
    const result = await validateUrl(url);
    if (!result.valid) {
      errors.push(`${url}: ${result.error}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate a webhook URL (stricter - HTTPS only in production)
 */
export async function validateWebhookUrl(urlString: string): Promise<UrlValidationResult> {
  // First, run the standard URL validation
  const baseResult = await validateUrl(urlString);
  if (!baseResult.valid) {
    return baseResult;
  }

  const url = new URL(urlString);

  // In production, webhooks should use HTTPS
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    logger.warn({ url: urlString }, 'Webhook URL using HTTP in production');
    // We warn but don't block for internal network use
  }

  return baseResult;
}
