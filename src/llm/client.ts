import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmResponse {
  content: string;
  model: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export async function callOpenRouter(
  messages: ChatMessage[],
  model?: string
): Promise<LlmResponse> {
  const apiKey = config.openrouterApiKey;

  if (!apiKey) {
    throw new Error('OpenRouter API key not configured');
  }

  const selectedModel = model || config.defaultLlmModel;

  logger.debug({ model: selectedModel }, 'Calling OpenRouter API');

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/your-repo', // Optional but recommended
      'X-Title': 'Web Scraper API',
    },
    body: JSON.stringify({
      model: selectedModel,
      messages,
      max_tokens: 4096,
      temperature: 0.1, // Low temperature for consistent extraction
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    logger.error({ status: response.status, error: errorText }, 'OpenRouter API error');
    throw new Error(`OpenRouter API error: ${response.status} ${errorText}`);
  }

  const data = await response.json() as {
    choices: Array<{ message: { content: string } }>;
    model: string;
    usage: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    };
  };

  return {
    content: data.choices[0]?.message?.content || '',
    model: data.model,
    usage: {
      promptTokens: data.usage.prompt_tokens,
      completionTokens: data.usage.completion_tokens,
      totalTokens: data.usage.total_tokens,
    },
  };
}
