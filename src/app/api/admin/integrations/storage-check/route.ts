import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import { describeServerKeys, supabaseAdmin } from '@/lib/supabase';
import { deletePrivateFiles, ensurePrivateBucket, uploadPrivateFile } from '@/lib/storage';

// A tiny valid PNG (1×1), used to prove an upload to private storage works.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

/**
 * GET /api/admin/integrations/storage-check (super admin): which Supabase keys the server has
 * (their kind only, never the key), and whether a test upload to private storage works.
 */
export const GET = withRoles(['super_admin'], async () => {
  const keys = describeServerKeys();
  // Ask Supabase directly, to see exactly what it answers with the server's key.
  const direct = await supabaseAdmin.storage.listBuckets().then(
    ({ data, error }) => (error ? `error: ${error.message}` : `ok: ${(data ?? []).map((b) => `${b.name}${b.public ? ' (public)' : ''}`).join(', ') || 'no buckets visible'}`),
    (e: Error) => `failed: ${e.message}`,
  );
  let bucket = 'ok';
  let upload = 'ok';
  try { await ensurePrivateBucket(); } catch (e) { bucket = (e as Error).message; }
  if (bucket === 'ok') {
    try {
      const { stored } = await uploadPrivateFile(PNG, 'healthcheck', { allowed: ['image'], maxBytes: 1024 * 1024, label: 'Test file' });
      await deletePrivateFiles([stored]).catch(() => null);
    } catch (e) { upload = (e as Error).message; }
  } else upload = 'skipped';
  return NextResponse.json({ ...keys, supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? null, bucketsSeen: direct, privateBucket: bucket, testUpload: upload, verdict: bucket === 'ok' && upload === 'ok' ? 'Uploads work.' : 'Uploads are failing: see the key kinds above.' });
});
