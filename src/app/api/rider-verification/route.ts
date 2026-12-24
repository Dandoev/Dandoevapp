import { NextRequest, NextResponse } from 'next/server';
import { withAuth, getClientIp, type ApiContext } from '@/lib/api-handler';
import { uploadPrivateFile, deletePrivateFiles, UploadRejectedError } from '@/lib/storage';
import { cleanWorkAreas, isWorkType } from '@/lib/work-details';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const IMAGE_MAX = 8 * 1024 * 1024; // 8 MB per screenshot
const VIDEO_MAX = 40 * 1024 * 1024; // 40 MB recording

/**
 * GET /api/rider-verification
 * The rider's verifications (latest first), without file paths.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const items = await prisma.riderVerification.findMany({
    where: { userId: ctx.user.sub },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      riderIdOnPlatform: true,
      rejectionReason: true,
      createdAt: true,
      verifiedAt: true,
      expiresAt: true,
      recordingPath: true,
      platform: { select: { id: true, name: true } },
    },
  });
  return NextResponse.json({
    success: true,
    data: items.map(({ recordingPath, ...v }) => ({ ...v, hasRecording: !!recordingPath })),
  });
});

/**
 * POST /api/rider-verification  (multipart/form-data)
 *   platformId          required
 *   riderId             required when the platform uses rider IDs
 *   platformPhone       phone number registered on the platform (optional)
 *   startedAt           required — month they started on the platform, YYYY-MM
 *   workType, workAreas kind of work, and areas as a JSON list (older app versions don't send them)
 *   activityScreenshot  required — dashboard work activity (trips or earnings, last 30 days)
 *   profileScreenshot   optional — platform profile showing name and photo
 *   recording           optional — short screen recording of the rider app
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'rider-verification', userId });

  const rl = await checkRateLimit(`rider-verify:${userId}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Please send the form with your screenshots.' }, { status: 400 });
  }

  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === 'string' ? v.trim() : '';
  };
  const file = (key: string) => {
    const v = form.get(key);
    return v && typeof v !== 'string' && v.size > 0 ? (v as File) : null;
  };

  const platformId = text('platformId');
  const riderId = text('riderId').slice(0, 100) || null;
  const platformPhone = text('platformPhone').replace(/[^\d+]/g, '').slice(0, 15) || null;
  const profileScreenshot = file('profileScreenshot');
  const activityScreenshot = file('activityScreenshot');
  const recording = file('recording');
  const startedAt = text('startedAt');

  const platform = platformId ? await prisma.riderPlatform.findUnique({ where: { id: platformId } }) : null;
  if (!platform || !platform.active) {
    return NextResponse.json({ error: 'Please choose the platform you ride for.' }, { status: 400 });
  }
  if (platform.requiresRiderId && !riderId) {
    return NextResponse.json({ error: `Please enter your ${platform.riderIdLabel || 'rider ID'}.` }, { status: 400 });
  }
  const started = /^\d{4}-(0[1-9]|1[0-2])$/.test(startedAt) ? new Date(`${startedAt}-01T00:00:00Z`) : null;
  if (!started || started > new Date() || started.getUTCFullYear() < 2000) {
    return NextResponse.json({ error: 'Please choose the month you started.' }, { status: 400 });
  }
  if (!activityScreenshot) {
    return NextResponse.json({ error: 'Please add a screenshot of your dashboard work activity.' }, { status: 400 });
  }

  const work: { employmentStatus?: string; workAreas?: string[] } = {};
  if (text('workType')) {
    if (!isWorkType(text('workType'))) return NextResponse.json({ error: 'Choose what describes your work.' }, { status: 400 });
    work.employmentStatus = text('workType');
  }
  if (text('workAreas')) {
    let sent: unknown = null;
    try { sent = JSON.parse(text('workAreas')); } catch { /* refused below */ }
    const checked = cleanWorkAreas(sent);
    if (!checked.areas) return NextResponse.json({ error: checked.error }, { status: 400 });
    work.workAreas = checked.areas;
  }

  const open = await prisma.riderVerification.findFirst({
    where: { userId, platformId, status: { in: ['pending', 'verified'] } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, expiresAt: true, profileScreenshotPath: true, activityScreenshotPath: true, recordingPath: true },
  });
  if (open?.status === 'verified' && (!open.expiresAt || open.expiresAt > new Date())) {
    return NextResponse.json({ error: `You're already verified as a ${platform.name} rider.` }, { status: 409 });
  }
  // Still being reviewed: the new details replace it (removed once the new ones are saved).
  const replacing = open?.status === 'pending' ? open : null;

  // ---- Upload evidence to private storage ----
  const folder = `rider-verification/${userId}`;
  const uploaded: string[] = [];
  let stage = 'uploading the profile screenshot';
  try {
    const profile = profileScreenshot
      ? await uploadPrivateFile(Buffer.from(await profileScreenshot.arrayBuffer()), folder, {
          allowed: ['image'], maxBytes: IMAGE_MAX, label: 'Profile screenshot',
        })
      : null;
    if (profile) uploaded.push(profile.stored);
    stage = 'uploading the activity screenshot';
    const activity = await uploadPrivateFile(Buffer.from(await activityScreenshot.arrayBuffer()), folder, {
      allowed: ['image'], maxBytes: IMAGE_MAX, label: 'Activity screenshot',
    });
    uploaded.push(activity.stored);
    stage = 'uploading the recording';
    const video = recording
      ? await uploadPrivateFile(Buffer.from(await recording.arrayBuffer()), folder, {
          allowed: ['video'], maxBytes: VIDEO_MAX, label: 'Screen recording',
        })
      : null;
    if (video) uploaded.push(video.stored);
    stage = 'checking for duplicates';

    // ---- Automatic fraud flags for the reviewer ----
    const flags: string[] = [];
    if (riderId || platformPhone) {
      const others = await prisma.riderVerification.findMany({
        where: {
          platformId,
          userId: { not: userId },
          status: { in: ['pending', 'verified', 'needs_info'] },
          OR: [...(riderId ? [{ riderIdOnPlatform: riderId }] : []), ...(platformPhone ? [{ platformPhone }] : [])],
        },
        select: { userId: true },
      });
      if (others.length > 0) flags.push(`Rider ID or phone already used by ${new Set(others.map((o) => o.userId)).size} other customer(s)`);
    }

    stage = 'saving the details';
    if (Object.keys(work).length) await prisma.user.update({ where: { id: userId }, data: work });
    const verification = await prisma.riderVerification.create({
      data: {
        userId,
        platformId,
        riderIdOnPlatform: riderId,
        platformPhone,
        profileScreenshotPath: profile?.stored ?? null,
        startedWorkingAt: started,
        activityScreenshotPath: activity.stored,
        recordingPath: video?.stored ?? null,
        flags,
      },
      select: { id: true, status: true },
    });

    stage = 'replacing the earlier submission';
    // The earlier submission that was still being reviewed is replaced by this one.
    if (replacing) {
      await prisma.riderVerification.deleteMany({ where: { id: replacing.id, status: 'pending' } });
      await deletePrivateFiles([replacing.profileScreenshotPath, replacing.activityScreenshotPath, replacing.recordingPath]).catch(() => null);
    }

    stage = 'recording the submission';
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'rider_verification_submitted',
        resource: 'rider_verification',
        resourceId: verification.id,
        details: `Submitted ${platform.name} rider verification${video ? ' with recording' : ''}.${flags.length ? ` Flags: ${flags.join('; ')}` : ''}`,
        ipAddress: getClientIp(req),
      },
    });

    log.info({ verificationId: verification.id, platform: platform.slug, flags }, 'Rider verification submitted');
    return NextResponse.json(
      { success: true, message: 'Thanks! Your work details are saved.', data: verification },
      { status: 201 }
    );
  } catch (error: any) {
    await deletePrivateFiles(uploaded); // don't leave orphaned evidence behind
    if (error instanceof UploadRejectedError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error({ error: error.message, stage }, 'Rider verification upload failed');
    // Keep the cause where staff can read it (Render's console is not kept).
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'rider_verification_failed',
        resource: 'rider_verification',
        details: `Failed while ${stage}: ${String(error?.message ?? error).slice(0, 400)}`,
        ipAddress: getClientIp(req),
      },
    }).catch(() => null);
    return NextResponse.json(
      { error: stage.startsWith('uploading') ? 'We could not upload your files. Please try again.' : 'We could not save your work details. Please try again.', code: 'RIDER_VERIFICATION_FAILED' },
      { status: 500 }
    );
  }
});
