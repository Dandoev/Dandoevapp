import { NextRequest, NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import { supabaseAdmin } from '@/lib/supabase';
import logger from '@/lib/logger';

export const POST = withRoles(['super_admin', 'operations_admin', 'fleet_manager'], async (req: NextRequest, ctx) => {
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) {
      return NextResponse.json({ error: 'Image storage is not configured' }, { status: 503 });
    }
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024) {
      return NextResponse.json({ error: 'Choose a JPEG or PNG image under 5 MB' }, { status: 400 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const header = bytes.toString('hex', 0, 8).toUpperCase();
    const mime = header.startsWith('FFD8FF') ? 'image/jpeg' : header.startsWith('89504E470D0A1A0A') ? 'image/png' : null;
    if (!mime) return NextResponse.json({ error: 'Only JPEG and PNG images are supported' }, { status: 415 });
    const bucket = 'bike-images';
    const { data: existing } = await supabaseAdmin.storage.getBucket(bucket);
    if (!existing) {
      const { error } = await supabaseAdmin.storage.createBucket(bucket, { public: true, fileSizeLimit: '5MB', allowedMimeTypes: ['image/jpeg', 'image/png'] });
      if (error && !/already exists/i.test(error.message)) throw error;
    }
    const path = `catalog/${crypto.randomUUID()}.${mime === 'image/png' ? 'png' : 'jpg'}`;
    const { error } = await supabaseAdmin.storage.from(bucket).upload(path, bytes, { contentType: mime, upsert: false });
    if (error) throw error;
    const { data } = supabaseAdmin.storage.from(bucket).getPublicUrl(path);
    logger.info({ adminId: ctx.user.sub, path }, 'Bike image uploaded');
    return NextResponse.json({ success: true, data: { url: data.publicUrl } });
  } catch (error) {
    logger.error({ error }, 'Bike image upload failed');
    return NextResponse.json({ error: 'Image upload failed. Check storage configuration and retry.' }, { status: 500 });
  }
});
