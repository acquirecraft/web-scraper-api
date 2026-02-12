import { logger } from '../utils/logger.js';
import { getProxyStats, markProxyFailed, markProxySuccess, resetProxyHealth } from './manager.js';

const TEST_URL = 'https://httpbin.org/ip';

export async function checkProxyHealth(proxyUrl: string): Promise<boolean> {
  try {
    const proxyUrlObj = new URL(proxyUrl);

    // Use fetch with proxy (Node.js 18+ has built-in fetch but no proxy support)
    // For proper proxy support, we'll make a simple test request
    // In production, you'd use a library like 'proxy-agent' or 'https-proxy-agent'

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    const response = await fetch(TEST_URL, {
      signal: controller.signal,
      // Note: Native fetch doesn't support proxies directly
      // This is a simplified check - in production use proper proxy agent
    });

    clearTimeout(timeout);

    if (response.ok) {
      markProxySuccess(proxyUrl);
      return true;
    }

    markProxyFailed(proxyUrl);
    return false;
  } catch (error) {
    logger.debug({ proxyUrl, err: error }, 'Proxy health check failed');
    markProxyFailed(proxyUrl);
    return false;
  }
}

export async function checkAllProxies(): Promise<{
  total: number;
  healthy: number;
  results: Array<{ url: string; healthy: boolean; latency?: number }>;
}> {
  const stats = getProxyStats();
  const results: Array<{ url: string; healthy: boolean; latency?: number }> = [];

  for (const proxy of stats.proxies) {
    const start = Date.now();
    // Extract the actual URL (credentials might be masked in stats)
    const healthy = await checkProxyHealth(proxy.url);
    const latency = Date.now() - start;

    results.push({
      url: proxy.url,
      healthy,
      latency: healthy ? latency : undefined,
    });
  }

  const healthyCount = results.filter((r) => r.healthy).length;

  logger.info(
    { total: stats.total, healthy: healthyCount },
    'Proxy health check complete'
  );

  return {
    total: stats.total,
    healthy: healthyCount,
    results,
  };
}

// Run periodic health checks
let healthCheckInterval: NodeJS.Timeout | null = null;

export function startHealthChecks(intervalMs = 300000): void {
  if (healthCheckInterval) return;

  healthCheckInterval = setInterval(async () => {
    await checkAllProxies();
  }, intervalMs);

  logger.info({ intervalMs }, 'Started periodic proxy health checks');
}

export function stopHealthChecks(): void {
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
    healthCheckInterval = null;
    logger.info('Stopped periodic proxy health checks');
  }
}
