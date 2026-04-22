import type { LLMClient } from './llm/index.js';
import { generateEmbedding } from './embedding-generator.js';

/**
 * Splits a job description into overlapping text chunks suitable for embedding.
 *
 * Strategy:
 * - Target chunk size: ~500 characters
 * - Overlap: ~100 characters (to preserve context across chunk boundaries)
 * - Splits on sentence/paragraph boundaries where possible to avoid cutting mid-sentence
 */
export function chunkJobDescription(content: string): string[] {
  const CHUNK_SIZE = 500;
  const OVERLAP = 100;

  const trimmed = content.trim();
  if (trimmed.length === 0) {
    return [];
  }

  // If the content fits in a single chunk, return it as-is
  if (trimmed.length <= CHUNK_SIZE) {
    return [trimmed];
  }

  // Split into sentences/paragraphs first to avoid cutting mid-sentence.
  // We split on paragraph breaks and sentence-ending punctuation.
  const segments = splitIntoSegments(trimmed);

  const chunks: string[] = [];
  let currentChunk = '';

  for (const segment of segments) {
    // If adding this segment would exceed the chunk size, flush the current chunk
    if (currentChunk.length > 0 && currentChunk.length + segment.length > CHUNK_SIZE) {
      chunks.push(currentChunk.trim());

      // Start the next chunk with the overlap tail of the current chunk
      const overlapStart = Math.max(0, currentChunk.length - OVERLAP);
      currentChunk = currentChunk.slice(overlapStart) + segment;
    } else {
      currentChunk += segment;
    }
  }

  // Flush any remaining content
  if (currentChunk.trim().length > 0) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

/**
 * Splits text into natural segments (paragraphs and sentences) while preserving
 * the delimiter so chunks can be reassembled without losing content.
 */
function splitIntoSegments(text: string): string[] {
  // Split on paragraph breaks first, then on sentence-ending punctuation
  const paragraphs = text.split(/(\n\s*\n)/);
  const segments: string[] = [];

  for (const para of paragraphs) {
    if (para.trim().length === 0) {
      // Preserve paragraph separators as part of the previous segment
      if (segments.length > 0) {
        segments[segments.length - 1] += para;
      }
      continue;
    }

    // Split paragraph into sentences
    const sentences = para.split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      if (sentence.length > 0) {
        segments.push(sentence + ' ');
      }
    }
  }

  return segments;
}

/**
 * Represents a row to be inserted into the `jd_chunks` table.
 */
export interface JDChunkRow {
  job_description_id: string;
  chunk_index: number;
  chunk_text: string;
  embedding: number[];
}

/**
 * Supabase-compatible DB client interface for inserting JD chunks.
 * Accepts any object with an `from()` method that returns an insert builder,
 * matching the Supabase JS client API.
 */
export interface SupabaseInsertClient {
  from(table: string): {
    insert(rows: JDChunkRow[]): Promise<{ error: { message: string } | null }>;
  };
}

/**
 * Embeds each chunk and inserts all rows into the `jd_chunks` table.
 * Chunks are processed sequentially to avoid overwhelming the embedding API.
 *
 * @throws if any embedding or DB insert fails
 */
export async function embedAndStoreJDChunks(
  jobDescriptionId: string,
  chunks: string[],
  llmClient: LLMClient,
  supabase: SupabaseInsertClient,
): Promise<void> {
  if (chunks.length === 0) {
    return;
  }

  const rows: JDChunkRow[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i];
    const embedding = await generateEmbedding(chunkText, llmClient);

    rows.push({
      job_description_id: jobDescriptionId,
      chunk_index: i,
      chunk_text: chunkText,
      embedding,
    });
  }

  const { error } = await supabase.from('jd_chunks').insert(rows);

  if (error) {
    throw new Error(`Failed to insert JD chunks into database: ${error.message}`);
  }
}
