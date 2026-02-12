// Proxy provider configurations and helpers
// This file provides utilities for working with popular proxy services

export interface ProxyProviderConfig {
  name: string;
  urlTemplate: string;
  authType: 'url' | 'header';
  documentation: string;
}

export const PROXY_PROVIDERS: Record<string, ProxyProviderConfig> = {
  brightdata: {
    name: 'Bright Data (Luminati)',
    urlTemplate: 'http://{username}:{password}@brd.superproxy.io:22225',
    authType: 'url',
    documentation: 'https://brightdata.com/documentation',
  },
  oxylabs: {
    name: 'Oxylabs',
    urlTemplate: 'http://{username}:{password}@pr.oxylabs.io:7777',
    authType: 'url',
    documentation: 'https://developers.oxylabs.io/',
  },
  smartproxy: {
    name: 'Smartproxy',
    urlTemplate: 'http://{username}:{password}@gate.smartproxy.com:7000',
    authType: 'url',
    documentation: 'https://smartproxy.com/docs',
  },
  iproyal: {
    name: 'IPRoyal',
    urlTemplate: 'http://{username}:{password}@geo.iproyal.com:12321',
    authType: 'url',
    documentation: 'https://iproyal.com/documentation',
  },
};

export function buildProxyUrl(
  provider: keyof typeof PROXY_PROVIDERS,
  username: string,
  password: string,
  options?: {
    country?: string;
    session?: string;
  }
): string {
  const config = PROXY_PROVIDERS[provider];
  if (!config) {
    throw new Error(`Unknown proxy provider: ${provider}`);
  }

  let url = config.urlTemplate
    .replace('{username}', encodeURIComponent(username))
    .replace('{password}', encodeURIComponent(password));

  // Add country targeting if supported
  if (options?.country) {
    // Most providers support country codes in the username
    url = url.replace(username, `${username}-country-${options.country}`);
  }

  // Add session for sticky sessions
  if (options?.session) {
    url = url.replace(username, `${username}-session-${options.session}`);
  }

  return url;
}

export function parseProxyUrl(url: string): {
  protocol: string;
  username?: string;
  password?: string;
  host: string;
  port: number;
} {
  const parsed = new URL(url);

  return {
    protocol: parsed.protocol.replace(':', ''),
    username: parsed.username || undefined,
    password: parsed.password || undefined,
    host: parsed.hostname,
    port: parseInt(parsed.port, 10) || (parsed.protocol === 'https:' ? 443 : 80),
  };
}
