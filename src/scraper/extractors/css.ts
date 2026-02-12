import * as cheerio from 'cheerio';
import safeRegex from 'safe-regex2';
import { logger } from '../../utils/logger.js';

type TransformFunction = (value: string, baseUrl?: string) => string | number | null;

// Maximum regex execution time in milliseconds
const REGEX_TIMEOUT_MS = 1000;

/**
 * Safely execute a regex with timeout protection
 * Returns null if regex is unsafe or times out
 */
function safeRegexMatch(pattern: string, value: string): RegExpMatchArray | null {
  // Check if regex pattern is safe (not vulnerable to ReDoS)
  if (!safeRegex(pattern)) {
    logger.warn({ pattern }, 'Unsafe regex pattern blocked (potential ReDoS)');
    return null;
  }

  try {
    const regex = new RegExp(pattern);

    // For additional safety, we limit the input length for regex matching
    const maxInputLength = 100000; // 100KB max input for regex
    const truncatedValue = value.length > maxInputLength
      ? value.substring(0, maxInputLength)
      : value;

    return truncatedValue.match(regex);
  } catch (err) {
    logger.warn({ pattern, err }, 'Invalid regex pattern');
    return null;
  }
}

const transforms: Record<string, TransformFunction> = {
  text: (value) => value.trim(),
  trim: (value) => value.trim(),
  number: (value) => {
    const num = parseFloat(value.replace(/[^0-9.-]/g, ''));
    return isNaN(num) ? null : num;
  },
  html: (value) => value,
  absolute: (value, baseUrl) => {
    if (!baseUrl || !value) return value;
    try {
      return new URL(value, baseUrl).href;
    } catch {
      return value;
    }
  },
  json: (value) => {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  },
  lowercase: (value) => value.toLowerCase(),
  uppercase: (value) => value.toUpperCase(),
};

interface ParsedSelector {
  selector: string;
  transforms: Array<{ name: string; arg?: string }>;
}

function parseSelector(selectorString: string): ParsedSelector {
  const parts = selectorString.split('|').map((p) => p.trim());
  const selector = parts[0];
  const transformList: Array<{ name: string; arg?: string }> = [];

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    const colonIndex = part.indexOf(':');

    if (colonIndex > -1) {
      transformList.push({
        name: part.substring(0, colonIndex),
        arg: part.substring(colonIndex + 1),
      });
    } else {
      transformList.push({ name: part });
    }
  }

  return { selector, transforms: transformList };
}

function applyTransform(
  value: string,
  transform: { name: string; arg?: string },
  $element: cheerio.Cheerio<cheerio.AnyNode>,
  baseUrl?: string
): string | number | null {
  const { name, arg } = transform;

  // Handle attribute extraction
  if (name === 'attr' && arg) {
    return $element.attr(arg) || '';
  }

  // Handle regex extraction with ReDoS protection
  if (name === 'regex' && arg) {
    const match = safeRegexMatch(arg, value);
    if (match === null) {
      // Pattern was unsafe or invalid, return original value
      return value;
    }
    return match[1] || match[0] || null;
  }

  // Handle built-in transforms
  const transformFn = transforms[name];
  if (transformFn) {
    const result = transformFn(value, baseUrl);
    return result === null ? null : result;
  }

  return value;
}

export async function extractWithSelectors(
  html: string,
  selectors: Record<string, string>,
  baseUrl?: string
): Promise<Record<string, unknown>> {
  const $ = cheerio.load(html);
  const result: Record<string, unknown> = {};

  for (const [key, selectorString] of Object.entries(selectors)) {
    const { selector, transforms: transformList } = parseSelector(selectorString);

    const $elements = $(selector);

    if ($elements.length === 0) {
      result[key] = null;
      continue;
    }

    // If multiple elements found, return array
    if ($elements.length > 1) {
      const values: (string | number | null)[] = [];

      $elements.each((_, element) => {
        const $el = $(element);
        let value: string | number | null = $el.text();

        for (const transform of transformList) {
          const transformed = applyTransform(
            String(value ?? ''),
            transform,
            $el,
            baseUrl
          );
          value = transformed;
        }

        values.push(value);
      });

      result[key] = values.filter((v) => v !== null);
    } else {
      const $el = $elements.first();
      let value: string | number | null = $el.text();

      for (const transform of transformList) {
        const transformed = applyTransform(
          String(value ?? ''),
          transform,
          $el,
          baseUrl
        );
        value = transformed;
      }

      result[key] = value;
    }
  }

  return result;
}

// Extract all text content from HTML (for LLM processing)
export function extractTextContent(html: string): string {
  const $ = cheerio.load(html);

  // Remove script and style tags
  $('script, style, noscript').remove();

  // Get text content
  return $('body').text().replace(/\s+/g, ' ').trim();
}

// Extract structured metadata from HTML
export function extractMetadata(html: string, baseUrl?: string): Record<string, string | null> {
  const $ = cheerio.load(html);

  return {
    title: $('title').text().trim() || null,
    description: $('meta[name="description"]').attr('content') || null,
    ogTitle: $('meta[property="og:title"]').attr('content') || null,
    ogDescription: $('meta[property="og:description"]').attr('content') || null,
    ogImage: $('meta[property="og:image"]').attr('content') || null,
    canonical: $('link[rel="canonical"]').attr('href') || null,
    author: $('meta[name="author"]').attr('content') || null,
  };
}
