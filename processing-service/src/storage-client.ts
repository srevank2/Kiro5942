/**
 * StorageClient — Supabase Storage integration for the Processing Service.
 *
 * Provides:
 *   - uploadFile(buffer, fileName, mimeType)  → storage URL
 *   - getSignedUrl(storageUrl)                → time-limited signed URL (1 hour)
 *   - deleteFile(storageUrl)                  → deletes file with retry logic
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SIGNED_URL_EXPIRY_SECONDS = 3600; // 1 hour
const DELETE_MAX_ATTEMPTS = 3;
const DELETE_BASE_DELAY_MS = 1_000; // 1s, 2s, 4s

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Extracts the file path from a Supabase Storage public URL.
 *
 * Supabase public URLs have the form:
 *   https://<project>.supabase.co/storage/v1/object/public/<bucket>/<path>
 *
 * We extract everything after `/public/<bucket>/` as the file path.
 */
function extractFilePath(storageUrl: string, bucket: string): string {
  // Match the path segment after /public/<bucket>/
  const marker = `/public/${bucket}/`;
  const idx = storageUrl.indexOf(marker);
  if (idx !== -1) {
    return storageUrl.slice(idx + marker.length);
  }

  // Fallback: try /object/public/<bucket>/ (same thing, different prefix)
  const altMarker = `/object/public/${bucket}/`;
  const altIdx = storageUrl.indexOf(altMarker);
  if (altIdx !== -1) {
    return storageUrl.slice(altIdx + altMarker.length);
  }

  // Last resort: treat the URL path after the last occurrence of the bucket name
  const bucketMarker = `/${bucket}/`;
  const bucketIdx = storageUrl.lastIndexOf(bucketMarker);
  if (bucketIdx !== -1) {
    return storageUrl.slice(bucketIdx + bucketMarker.length);
  }

  throw new Error(
    `Cannot extract file path from storage URL "${storageUrl}" for bucket "${bucket}"`,
  );
}

// ---------------------------------------------------------------------------
// StorageClient
// ---------------------------------------------------------------------------

export class StorageClient {
  private readonly supabase: SupabaseClient;
  private readonly bucket: string;

  constructor(supabase: SupabaseClient, bucket: string) {
    this.supabase = supabase;
    this.bucket = bucket;
  }

  /**
   * Uploads a file buffer to Supabase Storage and returns the public URL.
   *
   * @param buffer   - Raw file bytes
   * @param fileName - Storage path / file name (used as the object key)
   * @param mimeType - MIME type of the file (e.g. "application/pdf")
   * @returns        The public URL of the uploaded file
   * @throws         If the upload fails
   */
  async uploadFile(buffer: Buffer, fileName: string, mimeType: string): Promise<string> {
    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .upload(fileName, buffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      throw new Error(`Failed to upload file "${fileName}" to bucket "${this.bucket}": ${error.message}`);
    }

    // Build the public URL from the returned path
    const { data: urlData } = this.supabase.storage
      .from(this.bucket)
      .getPublicUrl(data.path);

    return urlData.publicUrl;
  }

  /**
   * Returns a time-limited signed download URL for the given storage URL.
   *
   * @param storageUrl - The public storage URL of the file
   * @returns          A signed URL valid for 1 hour
   * @throws           If the signed URL creation fails
   */
  async getSignedUrl(storageUrl: string): Promise<string> {
    const filePath = extractFilePath(storageUrl, this.bucket);

    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .createSignedUrl(filePath, SIGNED_URL_EXPIRY_SECONDS);

    if (error || !data?.signedUrl) {
      throw new Error(
        `Failed to create signed URL for "${storageUrl}": ${error?.message ?? 'no signed URL returned'}`,
      );
    }

    return data.signedUrl;
  }

  /**
   * Deletes a file from Supabase Storage with retry logic.
   *
   * Attempts deletion up to 3 times with exponential backoff (1s, 2s, 4s).
   * Throws a descriptive error if all attempts fail.
   *
   * @param storageUrl - The public storage URL of the file to delete
   * @throws           After 3 failed attempts
   */
  async deleteFile(storageUrl: string): Promise<void> {
    const filePath = extractFilePath(storageUrl, this.bucket);

    let lastError: Error | undefined;

    for (let attempt = 0; attempt < DELETE_MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        // Exponential backoff: 1s, 2s, 4s
        await sleep(DELETE_BASE_DELAY_MS * Math.pow(2, attempt - 1));
      }

      const { error } = await this.supabase.storage
        .from(this.bucket)
        .remove([filePath]);

      if (!error) {
        return; // success
      }

      lastError = new Error(error.message);
    }

    throw new Error(
      `Failed to delete file "${storageUrl}" from bucket "${this.bucket}" after ${DELETE_MAX_ATTEMPTS} attempts: ${lastError?.message ?? 'unknown error'}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates a `StorageClient` using environment variables:
 *   - SUPABASE_URL
 *   - SUPABASE_SERVICE_ROLE_KEY
 *   - STORAGE_BUCKET (default: "resumes")
 */
export function createStorageClient(): StorageClient {
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];

  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required',
    );
  }

  const bucket = process.env['STORAGE_BUCKET'] ?? 'resumes';
  const supabase = createClient(url, key);

  return new StorageClient(supabase, bucket);
}
