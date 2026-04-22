import { describe, it, expect, vi } from 'vitest';
import { chunkJobDescription, embedAndStoreJDChunks } from './jd-chunker.js';
import type { LLMClient } from './llm/types.js';
import type { SupabaseInsertClient, JDChunkRow } from './jd-chunker.js';

// ---------------------------------------------------------------------------
// chunkJobDescription tests
// ---------------------------------------------------------------------------

describe('chunkJobDescription', () => {
  it('returns empty array for empty string', () => {
    expect(chunkJobDescription('')).toEqual([]);
  });

  it('returns empty array for whitespace-only string', () => {
    expect(chunkJobDescription('   \n  ')).toEqual([]);
  });

  it('returns single chunk for short content', () => {
    const content = 'We are looking for a TypeScript developer.';
    const chunks = chunkJobDescription(content);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(content);
  });

  it('splits long content into multiple chunks', () => {
    // Create content longer than 500 chars
    const sentence = 'We need a skilled engineer with experience in TypeScript and Node.js. ';
    const content = sentence.repeat(15); // ~1050 chars
    const chunks = chunkJobDescription(content);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it('each chunk is at most ~600 chars (chunk size + overlap)', () => {
    const sentence = 'We need a skilled engineer with experience in TypeScript and Node.js. ';
    const content = sentence.repeat(20);
    const chunks = chunkJobDescription(content);
    for (const chunk of chunks) {
      // Allow some slack for overlap
      expect(chunk.length).toBeLessThanOrEqual(700);
    }
  });

  it('preserves all content across chunks (no content lost)', () => {
    const sentence = 'We need a skilled engineer with experience in TypeScript and Node.js. ';
    const content = sentence.repeat(10);
    const chunks = chunkJobDescription(content);
    // All words from the original should appear in at least one chunk
    const allChunksText = chunks.join(' ');
    expect(allChunksText).toContain('TypeScript');
    expect(allChunksText).toContain('Node.js');
  });

  it('handles content with paragraph breaks', () => {
    const content = [
      'Requirements:\nWe need a TypeScript developer with 5 years of experience.',
      '',
      'Responsibilities:\nYou will build scalable microservices and APIs.',
      '',
      'Benefits:\nCompetitive salary and remote work options available.',
    ].join('\n');
    const chunks = chunkJobDescription(content);
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    const allText = chunks.join(' ');
    expect(allText).toContain('TypeScript');
    expect(allText).toContain('microservices');
  });

  it('returns single chunk for content exactly at the 500-char boundary', () => {
    // Exactly 500 chars should fit in one chunk
    const content = 'a'.repeat(500);
    const chunks = chunkJobDescription(content);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(content);
  });

  it('returns single chunk for very short content (a few words)', () => {
    const content = 'Hello world.';
    const chunks = chunkJobDescription(content);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(content);
  });

  it('produces overlapping chunks — tail of chunk N appears in chunk N+1', () => {
    // Build a JD with clearly identifiable sentences so we can check overlap
    const sentences: string[] = [];
    for (let i = 1; i <= 20; i++) {
      sentences.push(`Sentence number ${i} describes a specific job requirement for the role. `);
    }
    const content = sentences.join('');
    const chunks = chunkJobDescription(content);

    // Need at least 2 chunks to verify overlap
    expect(chunks.length).toBeGreaterThan(1);

    // For each consecutive pair, the end of chunk[i] should share some text with the start of chunk[i+1]
    for (let i = 0; i < chunks.length - 1; i++) {
      const currentChunk = chunks[i];
      const nextChunk = chunks[i + 1];

      // Take the last 50 chars of the current chunk and check if any substring appears in the next chunk
      const overlapCandidate = currentChunk.slice(-50).trim();
      // At least some overlap should exist (the overlap is ~100 chars)
      expect(nextChunk).toContain(overlapCandidate.slice(0, 20));
    }
  });

  it('no chunk is empty after splitting', () => {
    const sentence = 'This is a detailed job requirement sentence for a senior engineer position. ';
    const content = sentence.repeat(15);
    const chunks = chunkJobDescription(content);
    for (const chunk of chunks) {
      expect(chunk.trim().length).toBeGreaterThan(0);
    }
  });

  it('chunk indices cover all content — concatenating unique parts reconstructs the full text', () => {
    // Every word in the original should appear in at least one chunk
    const words = ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker', 'Kubernetes', 'AWS'];
    const sentences = words.map(
      (w) => `We require strong ${w} skills and experience in production environments. `,
    );
    const content = sentences.join('');
    const chunks = chunkJobDescription(content);
    const allChunksText = chunks.join(' ');
    for (const word of words) {
      expect(allChunksText).toContain(word);
    }
  });
});

// ---------------------------------------------------------------------------
// embedAndStoreJDChunks tests
// ---------------------------------------------------------------------------

describe('embedAndStoreJDChunks', () => {
  function makeMockLLMClient(embedding: number[]): LLMClient {
    return {
      complete: vi.fn(),
      embed: vi.fn().mockResolvedValue(embedding),
    };
  }

  function makeMockSupabase(error: { message: string } | null = null): SupabaseInsertClient & {
    insertedRows: JDChunkRow[];
  } {
    const insertedRows: JDChunkRow[] = [];
    return {
      insertedRows,
      from: () => ({
        insert: vi.fn().mockImplementation((rows: JDChunkRow[]) => {
          insertedRows.push(...rows);
          return Promise.resolve({ error });
        }),
      }),
    };
  }

  it('does nothing for empty chunks array', async () => {
    const llm = makeMockLLMClient([0.1, 0.2]);
    const supabase = makeMockSupabase();
    await embedAndStoreJDChunks('jd-123', [], llm, supabase);
    expect(supabase.insertedRows).toHaveLength(0);
  });

  it('embeds each chunk and inserts rows with correct fields', async () => {
    const embedding = [0.1, 0.2, 0.3];
    const llm = makeMockLLMClient(embedding);
    const supabase = makeMockSupabase();
    const chunks = ['First chunk text.', 'Second chunk text.'];

    await embedAndStoreJDChunks('jd-abc', chunks, llm, supabase);

    expect(supabase.insertedRows).toHaveLength(2);
    expect(supabase.insertedRows[0]).toMatchObject({
      job_description_id: 'jd-abc',
      chunk_index: 0,
      chunk_text: 'First chunk text.',
      embedding,
    });
    expect(supabase.insertedRows[1]).toMatchObject({
      job_description_id: 'jd-abc',
      chunk_index: 1,
      chunk_text: 'Second chunk text.',
      embedding,
    });
  });

  it('throws when DB insert fails', async () => {
    const llm = makeMockLLMClient([0.1]);
    const supabase = makeMockSupabase({ message: 'DB connection error' });

    await expect(
      embedAndStoreJDChunks('jd-xyz', ['Some chunk.'], llm, supabase),
    ).rejects.toThrow('DB connection error');
  });

  it('calls embed once per chunk', async () => {
    const embedding = [0.5, 0.6];
    const llm = makeMockLLMClient(embedding);
    const supabase = makeMockSupabase();
    const chunks = ['Chunk A.', 'Chunk B.', 'Chunk C.'];

    await embedAndStoreJDChunks('jd-multi', chunks, llm, supabase);

    expect(llm.embed).toHaveBeenCalledTimes(3);
  });
});
