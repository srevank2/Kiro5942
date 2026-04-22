import { describe, it, expect, vi } from 'vitest';
import { SemanticMatcher, type SupabaseRPCClient, type RankedJDChunk } from './semantic-matcher.js';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makeMockSupabase(
  data: RankedJDChunk[] | null,
  error: { message: string } | null = null,
): SupabaseRPCClient {
  return {
    rpc: vi.fn().mockResolvedValue({ data, error }),
  };
}

const sampleChunks: RankedJDChunk[] = [
  {
    id: 'chunk-1',
    job_description_id: 'jd-abc',
    chunk_index: 0,
    chunk_text: 'We need a TypeScript developer.',
    similarity: 0.95,
  },
  {
    id: 'chunk-2',
    job_description_id: 'jd-abc',
    chunk_index: 1,
    chunk_text: 'Experience with Node.js is required.',
    similarity: 0.88,
  },
];

const sampleEmbedding = [0.1, 0.2, 0.3, 0.4, 0.5];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SemanticMatcher', () => {
  describe('findTopKChunks()', () => {
    it('returns ranked chunks from the database', async () => {
      const supabase = makeMockSupabase(sampleChunks);
      const matcher = new SemanticMatcher(supabase);

      const result = await matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 5);

      expect(result).toEqual(sampleChunks);
    });

    it('calls rpc with correct parameters', async () => {
      const supabase = makeMockSupabase(sampleChunks);
      const matcher = new SemanticMatcher(supabase);

      await matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 3);

      expect(supabase.rpc).toHaveBeenCalledWith('match_jd_chunks', {
        query_embedding: sampleEmbedding,
        match_job_description_id: 'jd-abc',
        match_count: 3,
      });
    });

    it('uses default k=5 when not specified', async () => {
      const supabase = makeMockSupabase(sampleChunks);
      const matcher = new SemanticMatcher(supabase);

      await matcher.findTopKChunks(sampleEmbedding, 'jd-abc');

      expect(supabase.rpc).toHaveBeenCalledWith('match_jd_chunks', {
        query_embedding: sampleEmbedding,
        match_job_description_id: 'jd-abc',
        match_count: 5,
      });
    });

    it('returns empty array when data is null', async () => {
      const supabase = makeMockSupabase(null);
      const matcher = new SemanticMatcher(supabase);

      const result = await matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 5);

      expect(result).toEqual([]);
    });

    it('throws when database returns an error', async () => {
      const supabase = makeMockSupabase(null, { message: 'pgvector query failed' });
      const matcher = new SemanticMatcher(supabase);

      await expect(
        matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 5),
      ).rejects.toThrow('pgvector query failed');
    });

    it('returns empty array when no chunks match', async () => {
      const supabase = makeMockSupabase([]);
      const matcher = new SemanticMatcher(supabase);

      const result = await matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 5);

      expect(result).toEqual([]);
    });

    it('calls the rpc function with the exact name "match_jd_chunks"', async () => {
      const supabase = makeMockSupabase(sampleChunks);
      const matcher = new SemanticMatcher(supabase);

      await matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 5);

      expect(supabase.rpc).toHaveBeenCalledWith('match_jd_chunks', expect.any(Object));
    });

    it('passes the embedding vector as-is without transformation', async () => {
      const embedding = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
      const supabase = makeMockSupabase(sampleChunks);
      const matcher = new SemanticMatcher(supabase);

      await matcher.findTopKChunks(embedding, 'jd-xyz', 5);

      expect(supabase.rpc).toHaveBeenCalledWith('match_jd_chunks', {
        query_embedding: embedding,
        match_job_description_id: 'jd-xyz',
        match_count: 5,
      });
    });

    it('works with k=1 to retrieve a single top chunk', async () => {
      const topChunk = sampleChunks[0];
      const supabase = makeMockSupabase([topChunk]);
      const matcher = new SemanticMatcher(supabase);

      const result = await matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 1);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(topChunk);
      expect(supabase.rpc).toHaveBeenCalledWith('match_jd_chunks', {
        query_embedding: sampleEmbedding,
        match_job_description_id: 'jd-abc',
        match_count: 1,
      });
    });

    it('works with a high-dimensional embedding vector (1536 dimensions)', async () => {
      const highDimEmbedding = Array.from({ length: 1536 }, (_, i) => i / 1536);
      const supabase = makeMockSupabase(sampleChunks);
      const matcher = new SemanticMatcher(supabase);

      await matcher.findTopKChunks(highDimEmbedding, 'jd-abc', 5);

      expect(supabase.rpc).toHaveBeenCalledWith('match_jd_chunks', {
        query_embedding: highDimEmbedding,
        match_job_description_id: 'jd-abc',
        match_count: 5,
      });
    });

    it('error message includes the database error text', async () => {
      const supabase = makeMockSupabase(null, { message: 'connection timeout' });
      const matcher = new SemanticMatcher(supabase);

      await expect(matcher.findTopKChunks(sampleEmbedding, 'jd-abc', 5)).rejects.toThrow(
        'connection timeout',
      );
    });
  });
});
