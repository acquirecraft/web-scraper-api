# Web Scraper API

A secure, self-hosted web scraper API with hybrid Playwright/Cheerio scraping, LLM-based extraction, and job queuing.

## Features

- **Hybrid Scraping**: Automatic selection between Cheerio (fast, for static HTML) and Playwright (for JS-rendered pages)
- **LLM Extraction**: Extract structured data from unstructured pages using OpenRouter/Claude/GPT
- **API Key Authentication**: Secure Bearer token authentication with rate limiting
- **Job Queue**: Async job processing with BullMQ + Redis
- **Proxy Support**: Built-in proxy rotation and health checking
- **Swagger Documentation**: Interactive API docs at `/docs`

## Quick Start

### Prerequisites

- Docker and Docker Compose
- An admin API key (you'll set this in your `.env` file)

### 1. Clone and Configure

```bash
cd web-scraper-api
cp .env.example .env
```

Edit `.env` and set your configuration:

```bash
# Required - generate a secure key
ADMIN_API_KEY=sk_admin_your-secure-random-key-here

# Optional - for LLM extraction
OPENROUTER_API_KEY=sk-or-v1-xxxx

# Optional - for proxy rotation
PROXY_LIST=http://user:pass@proxy1:8080,http://user:pass@proxy2:8080
```

### 2. Start with Docker

```bash
docker-compose up -d
```

The API will be available at `http://localhost:3000`

### 3. Test the API

```bash
# Health check
curl http://localhost:3000/health

# Scrape a page (replace with your admin key)
curl -X POST http://localhost:3000/scrape \
  -H "Authorization: Bearer sk_admin_your-key" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://example.com",
    "selectors": {
      "title": "h1 | text | trim",
      "links": "a | attr:href"
    }
  }'
```

## API Documentation

Once running, visit `http://localhost:3000/docs` for interactive Swagger documentation.

### Authentication

All endpoints (except `/health`) require an API key:

```
Authorization: Bearer sk_live_xxxxx
```

### Core Endpoints

#### POST /scrape

Scrape one or more URLs with CSS selectors or LLM extraction.

**Sync Mode (single URL, immediate response):**
```json
{
  "url": "https://example.com",
  "selectors": {
    "title": "h1",
    "price": ".price | text | trim | number"
  },
  "mode": "sync"
}
```

**Async Mode (multiple URLs, returns job ID):**
```json
{
  "urls": ["https://example.com/1", "https://example.com/2"],
  "selectors": { "title": "h1" },
  "mode": "async",
  "webhook": "https://your-server.com/callback"
}
```

**LLM Extraction:**
```json
{
  "url": "https://company.com/about",
  "llmExtract": {
    "prompt": "Extract company information",
    "schema": {
      "name": "string",
      "founded": "number",
      "employees": "string"
    }
  }
}
```

**With Pagination:**
```json
{
  "url": "https://example.com/listings",
  "selectors": { "items": ".listing-item" },
  "pagination": {
    "type": "click",
    "selector": "a.next-page",
    "maxPages": 10
  }
}
```

#### GET /jobs

List all jobs for your API key.

#### GET /jobs/:id

Get job status and results.

#### DELETE /jobs/:id

Cancel a running job.

### Admin Endpoints

#### POST /admin/keys

Create a new API key.

```json
{
  "name": "My App",
  "role": "user",
  "rateLimitPerMinute": 100,
  "rateLimitPerDay": 10000
}
```

#### GET /admin/keys

List all API keys.

#### DELETE /admin/keys/:id

Revoke an API key.

## Selector Syntax

The scraper supports piped transformations:

```
"selector | transform1 | transform2"
```

**Examples:**
- `"h1"` - Get text content of h1
- `"h1 | text | trim"` - Get trimmed text
- `".price | text | number"` - Convert to number
- `"a | attr:href"` - Get href attribute
- `"img | attr:src | absolute"` - Get absolute URL
- `".email | regex:([\w.-]+@[\w.-]+)"` - Extract with regex

**Available Transforms:**
- `text` - Get text content
- `trim` - Trim whitespace
- `number` - Parse as number
- `attr:name` - Get attribute value
- `html` - Get inner HTML
- `absolute` - Convert relative URL to absolute
- `json` - Parse as JSON
- `regex:pattern` - Extract with regex
- `lowercase` / `uppercase` - Change case

## Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `ADMIN_API_KEY` | Admin API key (required) | - |
| `PORT` | Server port | 3000 |
| `HOST` | Server host | 0.0.0.0 |
| `REDIS_URL` | Redis connection URL | redis://localhost:6379 |
| `DATABASE_PATH` | SQLite database path | ./data/scraper.db |
| `OPENROUTER_API_KEY` | OpenRouter API key for LLM | - |
| `DEFAULT_LLM_MODEL` | Default LLM model | anthropic/claude-3-haiku |
| `PROXY_LIST` | Comma-separated proxy URLs | - |
| `PROXY_SERVICE_URL` | Proxy service URL | - |
| `PROXY_SERVICE_KEY` | Proxy service credentials | - |
| `DEFAULT_RATE_LIMIT_PER_MINUTE` | Default rate limit | 100 |
| `DEFAULT_RATE_LIMIT_PER_DAY` | Default daily limit | 10000 |

## Development

### Local Development

```bash
# Install dependencies
npm install

# Install Playwright browsers
npx playwright install chromium

# Start Redis (required for job queue)
docker run -d -p 6379:6379 redis:7-alpine

# Create .env file
cp .env.example .env
# Edit .env with your settings

# Run in development mode
npm run dev
```

### Building

```bash
npm run build
npm start
```

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                   Docker Compose                     │
├─────────────────────────────────────────────────────┤
│  ┌───────────┐    ┌───────────┐    ┌─────────────┐  │
│  │   Redis   │◄───│  Scraper  │───►│   SQLite    │  │
│  │  (Queue)  │    │    API    │    │  (Storage)  │  │
│  └───────────┘    └─────┬─────┘    └─────────────┘  │
│                         │                            │
│                   ┌─────┴─────┐                      │
│                   │  Crawlee  │                      │
│                   │  Workers  │                      │
│                   └───────────┘                      │
└─────────────────────────────────────────────────────┘
```

## License

MIT
