import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { uploadProductImage, deleteProductImages, UploadRejectedError } from '@/lib/storage';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin', 'operations_admin'];
const MAX_IMAGES = 8;

async function audit(adminId: string, bikeId: string, details: string) {
  await prisma.auditLog.create({ data: { userId: adminId, action: 'bike_images_updated', resource: 'bike', resourceId: bikeId, details } });
}

/**
 * POST /api/admin/bikes/[id]/images  (multipart/form-data, one or more "files")
 * Upload bike photos. New photos are added after the existing ones; the first photo is the main one.
 */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const bike = await prisma.bike.findUnique({ where: { id }, select: { images: true, name: true } });
  if (!bike) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Choose one or more images to upload.' }, { status: 400 });
  }
  const files = form.getAll('files').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  if (files.length === 0) return NextResponse.json({ error: 'Choose one or more images to upload.' }, { status: 400 });
  if (bike.images.length + files.length > MAX_IMAGES) {
    return NextResponse.json({ error: `A bike can have up to ${MAX_IMAGES} photos (it has ${bike.images.length}).` }, { status: 400 });
  }

  const uploaded: string[] = [];
  try {
    for (const file of files) {
      uploaded.push(await uploadProductImage(Buffer.from(await file.arrayBuffer()), id));
    }
    // "push" appends in the database, so two uploads at once don't overwrite each other.
    const updated = await prisma.bike.update({
      where: { id },
      data: { images: { push: uploaded } },
      select: { images: true },
    });
    await audit(ctx.user.sub, id, `Added ${uploaded.length} photo(s) to ${bike.name}.`);
    return NextResponse.json({ success: true, data: { images: updated.images } }, { status: 201 });
  } catch (error: any) {
    await deleteProductImages(uploaded); // don't leave orphaned files behind
    if (error instanceof UploadRejectedError) return NextResponse.json({ error: error.message }, { status: 400 });
    logger.error({ error: error.message, bikeId: id }, 'Bike image upload failed');
    // Staff only: show the real reason (e.g. storage not configured) so it can be fixed.
    return NextResponse.json({ error: `Could not upload the images: ${error.message}` }, { status: 500 });
  }
});

/**
 * PATCH /api/admin/bikes/[id]/images  { images: string[] }
 * Reorder photos (the first becomes the main photo). Must contain exactly the current photos.
 */
export const PATCH = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const order: unknown = body?.images;
  const bike = await prisma.bike.findUnique({ where: { id }, select: { images: true, name: true } });
  if (!bike) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });

  const sameSet =
    Array.isArray(order) &&
    order.every((u) => typeof u === 'string') &&
    order.length === bike.images.length &&
    new Set(order).size === order.length &&
    order.every((u) => bike.images.includes(u as string));
  if (!sameSet) return NextResponse.json({ error: 'The new order must contain exactly the current photos.' }, { status: 400 });

  const updated = await prisma.bike.update({ where: { id }, data: { images: order as string[] }, select: { images: true } });
  await audit(ctx.user.sub, id, `Reordered photos of ${bike.name}.`);
  return NextResponse.json({ success: true, data: { images: updated.images } });
});

/**
 * DELETE /api/admin/bikes/[id]/images?url=…
 * Remove one photo from the bike and delete the file.
 */
export const DELETE = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const url = new URL(req.url).searchParams.get('url') || '';
  const bike = await prisma.bike.findUnique({ where: { id }, select: { images: true, name: true } });
  if (!bike) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });
  if (!bike.images.includes(url)) return NextResponse.json({ error: 'That photo is not on this bike.' }, { status: 404 });

  const updated = await prisma.bike.update({
    where: { id },
    data: { images: bike.images.filter((u) => u !== url) },
    select: { images: true },
  });
  await deleteProductImages([url]);
  await audit(ctx.user.sub, id, `Removed a photo from ${bike.name}.`);
  return NextResponse.json({ success: true, data: { images: updated.images } });
});
