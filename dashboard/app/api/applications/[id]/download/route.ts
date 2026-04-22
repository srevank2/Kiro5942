/**
 * Next.js App Router Route Handler
 *
 * GET /api/applications/[id]/download
 *
 * Returns a time-limited signed URL for downloading the original resume file
 * associated with the given Application Record.
 *
 * - Fetches the application's file_storage_url from the DB.
 * - Calls Supabase Storage createSignedUrl (1-hour expiry).
 * - Returns { downloadUrl: string }.
 * - Returns 404 if the application does not exist.
 *
 * Requirements: 7.2
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireRecruiter, isAuthError } from '../../../../../lib/auth';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SIGNED_URL_EXPIRY_SECONDS = 3600; // 1 hour

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createServiceClient(): ReturnType<typeof createClient> {
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];

  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required',
    );
  }

  return createClient(url, key);
}

/**
 * Extracts the file path from a Supabase Storage public URL.
 *
 * Supabase public URLs have the form:
 *   https://<project>.supabase.co/storage/v1/object/public/<bucket>/<path>
 */
function extractFilePath(storageUrl: string, bucket: string): string {
  const marker = `/public/${bucket}/`;
  const idx = storageUrl.indexOf(marker);
  if (idx !== -1) return storageUrl.slice(idx + marker.length);

  const altMarker = `/object/public/${bucket}/`;
  const altIdx = storageUrl.indexOf(altMarker);
  if (altIdx !== -1) return storageUrl.slice(altIdx + altMarker.length);

  const bucketMarker = `/${bucket}/`;
  const bucketIdx = storageUrl.lastIndexOf(bucketMarker);
  if (bucketIdx !== -1) return storageUrl.slice(bucketIdx + bucketMarker.length);

  throw new Error(
    `Cannot extract file path from storage URL "${storageUrl}" for bucket "${bucket}"`,
  );
}

// ---------------------------------------------------------------------------
// Route Handler
// ---------------------------------------------------------------------------

export async function GET(
  _request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const { id } = params;

  if (!id) {
    return NextResponse.json({ error: 'Application ID is required' }, { status: 400 });
  }

  // ── Authentication & authorization ────────────────────────────────────────
  const authResult = await requireRecruiter();
  if (isAuthError(authResult)) return authResult;

  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[GET /api/applications/[id]/download] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // ── Fetch the application to get the storage URL ───────────────────────────
  const { data: application, error: fetchError } = await supabase
    .from('applications')
    .select('id, file_storage_url, file_name')
    .eq('id', id)
    .single();

  if (fetchError || !application) {
    if (fetchError?.code === 'PGRST116' || !application) {
      return NextResponse.json({ error: 'Application not found' }, { status: 404 });
    }
    console.error(
      `[GET /api/applications/${id}/download] Failed to fetch application:`,
      (fetchError as { message?: string } | null)?.message,
    );
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const { file_storage_url: fileStorageUrl, file_name: fileName } = application as {
    id: string;
    file_storage_url: string;
    file_name: string;
  };

  // ── Generate a signed URL ──────────────────────────────────────────────────
  const bucket = process.env['STORAGE_BUCKET'] ?? 'resumes';

  let filePath: string;
  try {
    filePath = extractFilePath(fileStorageUrl, bucket);
  } catch (err) {
    console.error(
      `[GET /api/applications/${id}/download] Failed to extract file path from URL "${fileStorageUrl}":`,
      err,
    );
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const { data: signedData, error: signedError } = await supabase.storage
    .from(bucket)
    .createSignedUrl(filePath, SIGNED_URL_EXPIRY_SECONDS);

  if (signedError || !signedData?.signedUrl) {
    console.error(
      `[GET /api/applications/${id}/download] Failed to create signed URL:`,
      signedError?.message ?? 'no signed URL returned',
    );
    return NextResponse.json({ error: 'Failed to generate download URL' }, { status: 500 });
  }

  return NextResponse.json(
    {
      downloadUrl: signedData.signedUrl,
      fileName,
      expiresInSeconds: SIGNED_URL_EXPIRY_SECONDS,
    },
    { status: 200 },
  );
}
