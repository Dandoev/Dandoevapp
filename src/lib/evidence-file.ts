import { NextResponse } from 'next/server';
import { isPrivateFile, viewableUrl } from './storage';

const message = (text: string, status: number) =>
  new NextResponse(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/**
 * Address the admin page uses for a stored file. Private files go through `route`, which makes
 * a new link on each open, so they never expire on screen; other addresses pass through.
 */
export const evidenceUrl = (stored: string | null | undefined, route: string): string | null =>
  !stored ? null : isPrivateFile(stored) ? route : stored;

/** Send staff to a new short-lived link for a stored file, or say plainly why it can't open. */
export async function openEvidence(stored: string | null | undefined): Promise<NextResponse> {
  if (!stored) return message('This file is no longer available. There may be a newer one: refresh the dashboard.', 404);
  const url = await viewableUrl(stored);
  if (!url) return message('The file could not be opened right now. Please try again.', 502);
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'no-store' } });
}
