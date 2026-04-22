import type { LLMClient } from './llm/index.js';

/**
 * Generates an embedding vector for the given text using the provided LLM client.
 * Retries up to 3 total attempts with exponential backoff on failure.
 *
 * Backoff schedule: 1s → 2s → 4s (with up to 500ms random jitter each time).
 */
export async function generateEmbedding(
  text: string,
  llmClient: LLMClient,
): Promise<number[]> {
  const MAX_ATTEMPTS = 3;
  const BASE_DELAY_MS = 1000;
  const MAX_DELAY_MS = 30_000;

  let lastError: Error | undefined;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await llmClient.embed(text);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      if (attempt < MAX_ATTEMPTS - 1) {
        const jitter = Math.random() * 500;
        const delay = Math.min(BASE_DELAY_MS * Math.pow(2, attempt) + jitter, MAX_DELAY_MS);
        await sleep(delay);
      }
    }
  }

  throw new Error(
    `Embedding generation failed after ${MAX_ATTEMPTS} attempts: ${lastError?.message ?? 'unknown error'}`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
