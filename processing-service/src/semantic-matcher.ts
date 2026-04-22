/**
 * Represents a single row returned from the `jd_chunks` table,
 * ranked by cosine similarity to the query embedding.
 */
export interface RankedJDChunk {
  id: string;
  job_description_id: string;
  chunk_index: number;
  chunk_text: string;
  similarity: number; // cosine similarity score, 0–1
}

/**
 * Supabase-compatible DB client interface for the pgvector similarity query.
 * Matches the Supabase JS client RPC API.
 */
export interface SupabaseRPCClient {
  rpc(
    fn: string,
    params: Record<string, unknown>,
  ): Promise<{ data: RankedJDChunk[] | null; error: { message: string } | null }>;
}

/**
 * SemanticMatcher retrieves the top-K most semantically similar JD chunks
 * for a given resume embedding using pgvector cosine similarity.
 *
 * Requires a Supabase SQL function `match_jd_chunks` to be defined in the DB:
 *
 * ```sql
 * CREATE OR REPLACE FUNCTION match_jd_chunks(
 *   query_embedding   VECTOR(1536),
 *   match_job_description_id UUID,
 *   match_count       INT
 * )
 * RETURNS TABLE (
 *   id                UUID,
 *   job_description_id UUID,
 *   chunk_index       INT,
 *   chunk_text        TEXT,
 *   similarity        FLOAT
 * )
 * LANGUAGE sql STABLE
 * AS $$
 *   SELECT
 *     id,
 *     job_description_id,
 *     chunk_index,
 *     chunk_text,
 *     1 - (embedding <=> query_embedding) AS similarity
 *   FROM jd_chunks
 *   WHERE job_description_id = match_job_description_id
 *   ORDER BY embedding <=> query_embedding
 *   LIMIT match_count;
 * $$;
 * ```
 */
export class SemanticMatcher {
  private readonly supabase: SupabaseRPCClient;

  constructor(supabase: SupabaseRPCClient) {
    this.supabase = supabase;
  }

  /**
   * Finds the top-K JD chunks most similar to the given resume embedding.
   *
   * @param resumeEmbedding - The embedding vector for the resume text
   * @param jobDescriptionId - UUID of the job description to search within
   * @param k - Number of top chunks to return (default: 5)
   * @returns Ranked list of JD chunks, ordered by descending similarity
   * @throws if the database query fails
   */
  async findTopKChunks(
    resumeEmbedding: number[],
    jobDescriptionId: string,
    k = 5,
  ): Promise<RankedJDChunk[]> {
    const { data, error } = await this.supabase.rpc('match_jd_chunks', {
      query_embedding: resumeEmbedding,
      match_job_description_id: jobDescriptionId,
      match_count: k,
    });

    if (error) {
      throw new Error(`Semantic similarity query failed: ${error.message}`);
    }

    if (!data) {
      return [];
    }

    return data;
  }
}
