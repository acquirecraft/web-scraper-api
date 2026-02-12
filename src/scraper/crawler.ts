import { PlaywrightCrawler, CheerioCrawler, RequestQueue, Dataset, Configuration } from 'crawlee';
import { extractWithSelectors } from './extractors/css.js';
import { extractWithLlm } from '../llm/extractor.js';
import { getProxyConfiguration } from '../proxy/manager.js';
import { logger } from '../utils/logger.js';

export interface ScrapeOptions {
  urls: string[];
  selectors?: Record<string, string>;
  llmExtract?: {
    prompt: string;
    schema: Record<string, string>;
    model?: string;
  };
  renderJs?: boolean;
  waitFor?: string;
  pagination?: {
    type: 'click' | 'url' | 'infinite-scroll';
    selector?: string;
    urlPattern?: string;
    maxPages: number;
  };
  useProxy?: boolean;
  onProgress?: (progress: number, pagesScraped: number) => Promise<void>;
}

export interface ScrapeResult {
  url: string;
  data: Record<string, unknown>;
  timestamp: string;
  error?: string;
}

export async function runScrapeJob(options: ScrapeOptions): Promise<ScrapeResult[]> {
  const {
    urls,
    selectors,
    llmExtract,
    renderJs = false,
    waitFor,
    pagination,
    useProxy = false,
    onProgress,
  } = options;

  const results: ScrapeResult[] = [];
  let pagesScraped = 0;
  const totalPages = pagination ? urls.length * pagination.maxPages : urls.length;

  // Configure proxy if needed
  const proxyConfiguration = useProxy ? await getProxyConfiguration() : undefined;

  // Use Playwright for JS rendering, Cheerio for static HTML
  if (renderJs) {
    const crawler = new PlaywrightCrawler({
      proxyConfiguration,
      maxRequestsPerCrawl: totalPages,
      requestHandlerTimeoutSecs: 60,
      navigationTimeoutSecs: 30,
      async requestHandler({ page, request, enqueueLinks }) {
        const url = request.url;
        logger.debug({ url }, 'Processing page with Playwright');

        try {
          // Wait for specific element if specified
          if (waitFor) {
            await page.waitForSelector(waitFor, { timeout: 10000 });
          }

          // Get page content
          const html = await page.content();

          // Extract data
          let data: Record<string, unknown> = {};

          if (selectors) {
            data = await extractWithSelectors(html, selectors, url);
          }

          if (llmExtract) {
            const llmData = await extractWithLlm(html, llmExtract);
            data = { ...data, ...llmData };
          }

          results.push({
            url,
            data,
            timestamp: new Date().toISOString(),
          });

          pagesScraped++;
          if (onProgress) {
            await onProgress((pagesScraped / totalPages) * 100, pagesScraped);
          }

          // Handle pagination
          if (pagination && pagesScraped < totalPages) {
            if (pagination.type === 'click' && pagination.selector) {
              // Click pagination
              const nextButton = await page.$(pagination.selector);
              if (nextButton) {
                await nextButton.click();
                await page.waitForLoadState('networkidle');
                // Re-enqueue current URL with different key
                await enqueueLinks({
                  urls: [url],
                  label: `page-${pagesScraped}`,
                });
              }
            } else if (pagination.type === 'infinite-scroll') {
              // Scroll to load more
              await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
              await page.waitForTimeout(2000);
            }
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error';
          logger.error({ url, err: error }, 'Error processing page');
          results.push({
            url,
            data: {},
            timestamp: new Date().toISOString(),
            error: errorMessage,
          });
        }
      },
      failedRequestHandler({ request }, error) {
        logger.error({ url: request.url, err: error }, 'Request failed');
        results.push({
          url: request.url,
          data: {},
          timestamp: new Date().toISOString(),
          error: error.message,
        });
      },
    });

    await crawler.run(urls);
  } else {
    // Use Cheerio for faster static HTML parsing
    const crawler = new CheerioCrawler({
      proxyConfiguration,
      maxRequestsPerCrawl: totalPages,
      requestHandlerTimeoutSecs: 30,
      async requestHandler({ $, request, enqueueLinks }) {
        const url = request.url;
        logger.debug({ url }, 'Processing page with Cheerio');

        try {
          const html = $.html();

          // Extract data
          let data: Record<string, unknown> = {};

          if (selectors) {
            data = await extractWithSelectors(html, selectors, url);
          }

          if (llmExtract) {
            const llmData = await extractWithLlm(html, llmExtract);
            data = { ...data, ...llmData };
          }

          results.push({
            url,
            data,
            timestamp: new Date().toISOString(),
          });

          pagesScraped++;
          if (onProgress) {
            await onProgress((pagesScraped / totalPages) * 100, pagesScraped);
          }

          // Handle URL-based pagination
          if (pagination && pagination.type === 'url' && pagination.selector) {
            await enqueueLinks({
              selector: pagination.selector,
              limit: pagination.maxPages - pagesScraped,
            });
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error';
          logger.error({ url, err: error }, 'Error processing page');
          results.push({
            url,
            data: {},
            timestamp: new Date().toISOString(),
            error: errorMessage,
          });
        }
      },
      failedRequestHandler({ request }, error) {
        logger.error({ url: request.url, err: error }, 'Request failed');
        results.push({
          url: request.url,
          data: {},
          timestamp: new Date().toISOString(),
          error: error.message,
        });
      },
    });

    await crawler.run(urls);
  }

  return results;
}

// Simple single-page scrape for sync mode
export async function scrapeSinglePage(
  url: string,
  selectors?: Record<string, string>,
  llmExtract?: ScrapeOptions['llmExtract'],
  renderJs = false,
  waitFor?: string,
  useProxy = false
): Promise<ScrapeResult> {
  const results = await runScrapeJob({
    urls: [url],
    selectors,
    llmExtract,
    renderJs,
    waitFor,
    useProxy,
  });

  return results[0] || {
    url,
    data: {},
    timestamp: new Date().toISOString(),
    error: 'No result returned',
  };
}
