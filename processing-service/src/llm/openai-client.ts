import OpenAI from 'openai';
import type { LLMClient, LLMPrompt, JSONSchema } from './types.js';

export class OpenAIClient implements LLMClient {
  private readonly client: OpenAI;

  constructor() {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY environment variable is required but not set');
    }
    this.client = new OpenAI({ apiKey });
  }

  async complete<T>(prompt: LLMPrompt, schema: JSONSchema): Promise<T> {
    let response;
    try {
      response = await this.client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'response',
            schema,
            strict: true,
          },
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`OpenAI chat completion failed: ${message}`);
    }

    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new Error('OpenAI returned an empty response content');
    }

    try {
      return JSON.parse(content) as T;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse OpenAI response as JSON: ${message}`);
    }
  }

  async embed(text: string): Promise<number[]> {
    let response;
    try {
      response = await this.client.embeddings.create({
        model: 'text-embedding-3-small',
        input: text,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`OpenAI embedding request failed: ${message}`);
    }

    const embedding = response.data[0]?.embedding;
    if (!embedding) {
      throw new Error('OpenAI returned no embedding data');
    }

    return embedding;
  }
}
