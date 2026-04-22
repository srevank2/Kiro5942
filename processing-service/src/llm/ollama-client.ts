import type { LLMClient, LLMPrompt, JSONSchema } from './types.js';

interface OllamaChatResponse {
  message: {
    role: string;
    content: string;
  };
}

interface OllamaEmbeddingResponse {
  embedding: number[];
}

export class OllamaClient implements LLMClient {
  private readonly baseUrl: string;

  constructor() {
    this.baseUrl = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434';
  }

  async complete<T>(prompt: LLMPrompt, schema: JSONSchema): Promise<T> {
    const url = `${this.baseUrl}/api/chat`;
    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'llama3.2',
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          format: schema,
          stream: false,
        }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Ollama chat request failed: ${message}`);
    }

    if (!response.ok) {
      throw new Error(
        `Ollama chat request returned non-2xx status: ${response.status} ${response.statusText}`,
      );
    }

    let body: OllamaChatResponse;
    try {
      body = (await response.json()) as OllamaChatResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse Ollama chat response body: ${message}`);
    }

    const content = body.message?.content;
    if (!content) {
      throw new Error('Ollama returned an empty message content');
    }

    try {
      return JSON.parse(content) as T;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse Ollama message content as JSON: ${message}`);
    }
  }

  async embed(text: string): Promise<number[]> {
    const url = `${this.baseUrl}/api/embeddings`;
    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nomic-embed-text',
          prompt: text,
        }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Ollama embedding request failed: ${message}`);
    }

    if (!response.ok) {
      throw new Error(
        `Ollama embedding request returned non-2xx status: ${response.status} ${response.statusText}`,
      );
    }

    let body: OllamaEmbeddingResponse;
    try {
      body = (await response.json()) as OllamaEmbeddingResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse Ollama embedding response body: ${message}`);
    }

    if (!body.embedding) {
      throw new Error('Ollama returned no embedding in response');
    }

    return body.embedding;
  }
}
