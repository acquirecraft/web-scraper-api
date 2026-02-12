import { ProxyConfiguration } from 'crawlee';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

interface ProxyInfo {
  url: string;
  healthy: boolean;
  lastUsed: Date;
  failureCount: number;
}

let proxyList: ProxyInfo[] = [];
let currentProxyIndex = 0;

// Initialize proxy list from config
function initProxyList(): void {
  if (proxyList.length > 0) return;

  // Parse proxy list from environment
  if (config.proxyList) {
    const proxies = config.proxyList.split(',').map((p) => p.trim()).filter(Boolean);
    proxyList = proxies.map((url) => ({
      url,
      healthy: true,
      lastUsed: new Date(0),
      failureCount: 0,
    }));
    logger.info({ count: proxyList.length }, 'Loaded proxy list');
  }

  // If proxy service URL is configured, add it as a single proxy
  if (config.proxyServiceUrl) {
    let proxyUrl = config.proxyServiceUrl;

    // Add credentials if provided
    if (config.proxyServiceKey) {
      const url = new URL(proxyUrl);
      url.username = config.proxyServiceKey.split(':')[0] || '';
      url.password = config.proxyServiceKey.split(':')[1] || '';
      proxyUrl = url.toString();
    }

    proxyList.push({
      url: proxyUrl,
      healthy: true,
      lastUsed: new Date(0),
      failureCount: 0,
    });
    logger.info('Loaded proxy service URL');
  }
}

export function getNextProxy(): string | null {
  initProxyList();

  if (proxyList.length === 0) {
    return null;
  }

  // Find next healthy proxy using round-robin
  const startIndex = currentProxyIndex;
  do {
    const proxy = proxyList[currentProxyIndex];
    currentProxyIndex = (currentProxyIndex + 1) % proxyList.length;

    if (proxy.healthy) {
      proxy.lastUsed = new Date();
      return proxy.url;
    }
  } while (currentProxyIndex !== startIndex);

  // All proxies are unhealthy, reset and try anyway
  logger.warn('All proxies marked as unhealthy, resetting health status');
  proxyList.forEach((p) => {
    p.healthy = true;
    p.failureCount = 0;
  });

  const proxy = proxyList[0];
  proxy.lastUsed = new Date();
  return proxy.url;
}

export function markProxyFailed(proxyUrl: string): void {
  const proxy = proxyList.find((p) => p.url === proxyUrl);
  if (proxy) {
    proxy.failureCount++;
    if (proxy.failureCount >= 3) {
      proxy.healthy = false;
      logger.warn({ url: proxyUrl }, 'Proxy marked as unhealthy');
    }
  }
}

export function markProxySuccess(proxyUrl: string): void {
  const proxy = proxyList.find((p) => p.url === proxyUrl);
  if (proxy) {
    proxy.failureCount = 0;
    proxy.healthy = true;
  }
}

export async function getProxyConfiguration(): Promise<ProxyConfiguration | undefined> {
  initProxyList();

  if (proxyList.length === 0) {
    logger.debug('No proxies configured');
    return undefined;
  }

  // Create Crawlee proxy configuration
  return new ProxyConfiguration({
    proxyUrls: proxyList.filter((p) => p.healthy).map((p) => p.url),
  });
}

export function getProxyStats(): {
  total: number;
  healthy: number;
  unhealthy: number;
  proxies: Array<{
    url: string;
    healthy: boolean;
    failureCount: number;
    lastUsed: string;
  }>;
} {
  initProxyList();

  return {
    total: proxyList.length,
    healthy: proxyList.filter((p) => p.healthy).length,
    unhealthy: proxyList.filter((p) => !p.healthy).length,
    proxies: proxyList.map((p) => ({
      url: p.url.replace(/\/\/[^:]+:[^@]+@/, '//***:***@'), // Mask credentials
      healthy: p.healthy,
      failureCount: p.failureCount,
      lastUsed: p.lastUsed.toISOString(),
    })),
  };
}

export function resetProxyHealth(): void {
  proxyList.forEach((p) => {
    p.healthy = true;
    p.failureCount = 0;
  });
  logger.info('Proxy health reset');
}
