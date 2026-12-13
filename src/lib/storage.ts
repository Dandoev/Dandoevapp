import { supabaseAdmin } from './supabase';

export interface UploadResult {
  url: string;
  publicId: string;
  provider: 'supabase' | 'mock';
}

/**
 * Simple magic-number based MIME type detection.
 * Supports PDF, JPEG, PNG.
 */
function getMimeType(buffer: Buffer): string {
  const header = buffer.toString('hex', 0, 8).toUpperCase();
  if (header.startsWith('25504446')) return 'application/pdf';
  if (header.startsWith('FFD8FF')) return 'image/jpeg';
  if (header.startsWith('89504E47')) return 'image/png';
  return 'application/octet-stream';
}

/**
 * Upload an image or PDF to Supabase Storage.
 * Exclusively uses Supabase for production-ready storage.
 */
export async function uploadFile(
  buffer: Buffer,
  folder: string = 'documents',
  fileName?: string
): Promise<UploadResult> {
  const contentType = getMimeType(buffer);
  const finalFileName = fileName || `file_${Date.now()}`;
  
  const hasSupabase = !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (hasSupabase) {
    const bucketName = 'dandoev-docs';
    const filePath = `${folder}/${finalFileName}`;
    
    try {
      const { data, error } = await supabaseAdmin.storage
        .from(bucketName)
        .upload(filePath, buffer, {
          upsert: true,
          contentType: contentType
        });

      if (error) throw error;

      const { data: { publicUrl } } = supabaseAdmin.storage
        .from(bucketName)
        .getPublicUrl(filePath);

      return {
        url: publicUrl,
        publicId: data?.path || filePath,
        provider: 'supabase'
      };
    } catch (error: any) {
      console.error('Supabase upload error:', error.message);
    }
  }

  // Fallback to Mock for development if no credentials
  console.warn('No Supabase credentials found. Using simulated upload.');
  await new Promise((r) => setTimeout(r, 500));
  return {
    url: `https://mock-storage.com/${folder}/${finalFileName}`,
    publicId: `mock_${Date.now()}`,
    provider: 'mock'
  };
}

const STORAGE_BUCKET = 'dandoev-docs';

/**
 * Delete previously uploaded files, given the public URLs returned by uploadFile().
 * URLs that don't belong to our Supabase bucket (e.g. mock uploads) are skipped.
 * Best effort: returns the number of files removed and never throws.
 */
export async function deleteStoredFiles(fileUrls: string[]): Promise<number> {
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const paths = fileUrls
    .map((url) => {
      const idx = url.indexOf(marker);
      return idx === -1 ? null : decodeURIComponent(url.slice(idx + marker.length));
    })
    .filter((p): p is string => !!p);

  if (paths.length === 0) return 0;

  try {
    const { data, error } = await supabaseAdmin.storage.from(STORAGE_BUCKET).remove(paths);
    if (error) throw error;
    return data?.length ?? 0;
  } catch (error: any) {
    console.error('Supabase file deletion error:', error.message);
    return 0;
  }
}

// ============================================================
// Private evidence storage (KYC documents, selfies, rider screenshots)
// Files go to a PRIVATE bucket and are only viewable through short-lived
// signed links generated for staff. Stored values look like "private:<path>".
// The bucket ("dandoev-private", not public) is created automatically on the first upload.
// ============================================================

export const PRIVATE_BUCKET = 'dandoev-private';
const PRIVATE_PREFIX = 'private:';

export type FileKind = 'image' | 'pdf' | 'video';

const KIND_FOR_MIME: Record<string, FileKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'application/pdf': 'pdf',
  'video/mp4': 'video',
  'video/quicktime': 'video',
};

const EXTENSION_FOR_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

const PRIVATE_MAX_BYTES = 50 * 1024 * 1024; // largest private file: 40 MB screen recording

let privateBucketReady: Promise<void> | null = null;
/** Create the private bucket if this Supabase project doesn't have it yet (once per server start). */
export function ensurePrivateBucket(): Promise<void> {
  privateBucketReady ??= (async () => {
    const { data } = await supabaseAdmin.storage.getBucket(PRIVATE_BUCKET);
    if (data) {
      if (data.public) throw new Error(`Storage bucket "${PRIVATE_BUCKET}" is public; switch it to private in Supabase.`);
      return;
    }
    const { error } = await supabaseAdmin.storage.createBucket(PRIVATE_BUCKET, {
      public: false,
      fileSizeLimit: PRIVATE_MAX_BYTES,
      allowedMimeTypes: Object.keys(KIND_FOR_MIME),
    });
    if (error && /row-level security/i.test(error.message)) {
      // Only an anon/publishable key gets this: the service-role key bypasses row-level security.
      throw new Error('Supabase refused the upload: SUPABASE_SERVICE_ROLE_KEY on the server is not the service-role (secret) key. Set it to the service_role / secret key from Supabase → Project Settings → API keys.');
    }
    if (error && !/already exists/i.test(error.message)) throw new Error(`Could not create the private storage bucket: ${error.message}`);
  })().catch((err) => { privateBucketReady = null; throw err; });
  return privateBucketReady;
}

/** Detect a file's real type from its first bytes (never trust the file name or browser). */
export function detectFileType(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  const hex = buffer.toString('hex', 0, 4).toUpperCase();
  if (hex.startsWith('FFD8FF')) return 'image/jpeg';
  if (hex === '89504E47') return 'image/png';
  if (hex === '25504446') return 'application/pdf';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    // iPhone photos (HEIC/HEIF) share the MP4 container: they are images, not videos.
    if (/^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand)) return 'image/heic';
    return brand.startsWith('qt') ? 'video/quicktime' : 'video/mp4';
  }
  return null;
}

export class UploadRejectedError extends Error {}

/**
 * Validate and upload a file to private storage. Throws UploadRejectedError with a
 * message the customer can act on when the file is the wrong type or too large.
 */
export async function uploadPrivateFile(
  buffer: Buffer,
  folder: string,
  opts: { allowed: FileKind[]; maxBytes: number; label: string }
): Promise<{ stored: string; mimeType: string; size: number }> {
  if (buffer.length === 0) throw new UploadRejectedError(`${opts.label}: the file is empty.`);
  if (buffer.length > opts.maxBytes) {
    throw new UploadRejectedError(`${opts.label}: file is too large (max ${Math.round(opts.maxBytes / 1024 / 1024)} MB).`);
  }

  const mimeType = detectFileType(buffer);
  if (mimeType === 'image/heic') {
    throw new UploadRejectedError(`${opts.label}: this photo is in iPhone's HEIC format. Update the DandoEV app, or take a screenshot of it and upload that.`);
  }
  const kind = mimeType ? KIND_FOR_MIME[mimeType] : undefined;
  if (!mimeType || !kind || !opts.allowed.includes(kind)) {
    const names = opts.allowed.map((k) => (k === 'image' ? 'JPG/PNG image' : k === 'pdf' ? 'PDF' : 'MP4/MOV video')).join(' or ');
    throw new UploadRejectedError(`${opts.label}: please upload a ${names}.`);
  }

  if (!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    // Never pretend to store identity evidence.
    throw new Error('Private storage is not configured (Supabase credentials missing).');
  }

  await ensurePrivateBucket();
  const path = `${folder.replace(/[^a-zA-Z0-9/_-]/g, '')}/${crypto.randomUUID()}.${EXTENSION_FOR_MIME[mimeType]}`;
  const { error } = await supabaseAdmin.storage.from(PRIVATE_BUCKET).upload(path, buffer, {
    contentType: mimeType,
    upsert: false,
  });
  if (error) throw new Error(`Private upload failed: ${error.message}`);

  return { stored: `${PRIVATE_PREFIX}${path}`, mimeType, size: buffer.length };
}

export function isPrivateFile(stored: string | null | undefined): boolean {
  return !!stored && stored.startsWith(PRIVATE_PREFIX);
}

/**
 * A viewable link for a stored file. Private files get a signed link that
 * expires (default 10 minutes); older public URLs are returned unchanged.
 */
export async function viewableUrl(stored: string | null | undefined, expiresInSeconds = 600): Promise<string | null> {
  if (!stored) return null;
  if (!isPrivateFile(stored)) return stored;
  const { data, error } = await supabaseAdmin.storage
    .from(PRIVATE_BUCKET)
    .createSignedUrl(stored.slice(PRIVATE_PREFIX.length), expiresInSeconds);
  if (error) {
    console.error('Signed URL error:', error.message);
    return null;
  }
  return data.signedUrl;
}

/** Delete private files (best effort). */
export async function deletePrivateFiles(stored: (string | null | undefined)[]): Promise<void> {
  const paths = stored.filter(isPrivateFile).map((s) => (s as string).slice(PRIVATE_PREFIX.length));
  if (paths.length === 0) return;
  const { error } = await supabaseAdmin.storage.from(PRIVATE_BUCKET).remove(paths);
  if (error) console.error('Private file deletion error:', error.message);
}

// ============================================================
// Product images (public) — bike photos shown in the shop
// Stored in a PUBLIC bucket, separate from the private KYC bucket.
// The bucket is created automatically the first time an image is uploaded.
// ============================================================

export const PRODUCT_BUCKET = 'dandoev-products';
const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

async function ensureProductBucket(): Promise<void> {
  const { data } = await supabaseAdmin.storage.getBucket(PRODUCT_BUCKET);
  if (data) return;
  const { error } = await supabaseAdmin.storage.createBucket(PRODUCT_BUCKET, {
    public: true,
    fileSizeLimit: PRODUCT_IMAGE_MAX_BYTES,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  });
  if (error && !/already exists/i.test(error.message)) throw new Error(`Could not create the product image bucket: ${error.message}`);
}

const hasSupabaseServiceCredentials = () =>
  !!(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY));

function validatePublicImage(buffer: Buffer): { mimeType: string; ext: string } {
  if (buffer.length === 0) throw new UploadRejectedError('The image is empty.');
  if (buffer.length > PRODUCT_IMAGE_MAX_BYTES) throw new UploadRejectedError('Each image must be 5 MB or smaller.');
  const mimeType = detectFileType(buffer);
  if (!mimeType || KIND_FOR_MIME[mimeType] !== 'image') {
    throw new UploadRejectedError('Please upload JPG, PNG or WebP images.');
  }
  return { mimeType, ext: EXTENSION_FOR_MIME[mimeType] };
}

async function uploadPublicProductObject(buffer: Buffer, path: string, mimeType: string): Promise<string> {
  await ensureProductBucket();
  const { error } = await supabaseAdmin.storage.from(PRODUCT_BUCKET).upload(path, buffer, {
    contentType: mimeType,
    upsert: false,
    cacheControl: '31536000', // images never change once uploaded (new uploads get new names)
  });
  if (error) throw new Error(`Image upload failed: ${error.message}`);
  return supabaseAdmin.storage.from(PRODUCT_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Upload one bike photo and return its public URL. Throws UploadRejectedError for bad files. */
export async function uploadProductImage(buffer: Buffer, bikeId: string): Promise<string> {
  const { mimeType, ext } = validatePublicImage(buffer);
  if (!hasSupabaseServiceCredentials()) {
    throw new Error('Image storage is not configured (Supabase credentials missing).');
  }
  const path = `bikes/${bikeId.replace(/[^a-zA-Z0-9-]/g, '')}/${crypto.randomUUID()}.${ext}`;
  return uploadPublicProductObject(buffer, path, mimeType);
}

const DATA_URL_LOGO_MAX_BYTES = 512 * 1024;

/** Upload an invoice company logo and return its public URL (or a data URI when Supabase storage is unconfigured). */
export async function uploadCompanyLogo(buffer: Buffer): Promise<string> {
  const { mimeType, ext } = validatePublicImage(buffer);
  if (hasSupabaseServiceCredentials()) {
    const path = `branding/invoice-logo-${crypto.randomUUID()}.${ext}`;
    return uploadPublicProductObject(buffer, path, mimeType);
  }
  if (buffer.length > DATA_URL_LOGO_MAX_BYTES) {
    throw new UploadRejectedError('Logo storage is not configured; upload an image smaller than 512 KB or configure Supabase storage.');
  }
  return `data:${mimeType};base64,${buffer.toString('base64')}`;
}

/** Delete bike photos previously returned by uploadProductImage (others are ignored). */
export async function deleteProductImages(urls: string[]): Promise<void> {
  const marker = `/storage/v1/object/public/${PRODUCT_BUCKET}/`;
  const paths = urls
    .map((u) => (u.includes(marker) ? decodeURIComponent(u.slice(u.indexOf(marker) + marker.length)) : null))
    .filter((p): p is string => !!p);
  if (paths.length === 0) return;
  const { error } = await supabaseAdmin.storage.from(PRODUCT_BUCKET).remove(paths);
  if (error) console.error('Product image deletion error:', error.message);
}
