import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createLLMClient, OpenAIClient, OllamaClient } from './index.js';

describe('createLLMClient factory', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  // --- Routing: LLM_PROVIDER=openai ---

  it('returns an OpenAIClient when LLM_PROVIDER=openai', () => {
    process.env['LLM_PROVIDER'] = 'openai';
    process.env['OPENAI_API_KEY'] = 'test-key';
    const client = createLLMClient();
    expect(client).toBeInstanceOf(OpenAIClient);
  });

  it('defaults to OpenAIClient when LLM_PROVIDER is not set', () => {
    delete process.env['LLM_PROVIDER'];
    process.env['OPENAI_API_KEY'] = 'test-key';
    const client = createLLMClient();
    expect(client).toBeInstanceOf(OpenAIClient);
  });

  it('throws when LLM_PROVIDER=openai but OPENAI_API_KEY is missing', () => {
    process.env['LLM_PROVIDER'] = 'openai';
    delete process.env['OPENAI_API_KEY'];
    expect(() => createLLMClient()).toThrow('OPENAI_API_KEY');
  });

  // --- Routing: LLM_PROVIDER=ollama ---

  it('returns an OllamaClient when LLM_PROVIDER=ollama', () => {
    process.env['LLM_PROVIDER'] = 'ollama';
    const client = createLLMClient();
    expect(client).toBeInstanceOf(OllamaClient);
  });

  it('OllamaClient uses the OLLAMA_BASE_URL from environment', () => {
    process.env['LLM_PROVIDER'] = 'ollama';
    process.env['OLLAMA_BASE_URL'] = 'http://custom-host:11434';

    // Mock fetch so we can inspect the URL the client calls
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ embedding: [0.1, 0.2] }), { status: 200 }),
    );

    const client = createLLMClient();
    expect(client).toBeInstanceOf(OllamaClient);

    // Trigger an embed call to verify the base URL is wired into requests
    void (client as OllamaClient).embed('test text');

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://custom-host:11434/api/embeddings',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('OllamaClient falls back to http://localhost:11434 when OLLAMA_BASE_URL is not set', () => {
    process.env['LLM_PROVIDER'] = 'ollama';
    delete process.env['OLLAMA_BASE_URL'];

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ embedding: [0.1, 0.2] }), { status: 200 }),
    );

    const client = createLLMClient() as OllamaClient;
    void client.embed('test text');

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:11434/api/embeddings',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
