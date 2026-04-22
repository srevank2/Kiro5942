export type { LLMClient, LLMPrompt, JSONSchema } from './types.js';
export { OpenAIClient } from './openai-client.js';
export { OllamaClient } from './ollama-client.js';

import type { LLMClient } from './types.js';
import { OpenAIClient } from './openai-client.js';
import { OllamaClient } from './ollama-client.js';

export function createLLMClient(): LLMClient {
  const provider = process.env.LLM_PROVIDER ?? 'openai';
  if (provider === 'ollama') {
    return new OllamaClient();
  }
  return new OpenAIClient();
}
