import type { NextRequest } from 'next/server';

/**
 * The site's public address for redirects from route handlers. Behind nginx (AWS),
 * req.nextUrl.origin is the internal http://localhost:3000, so prefer NEXT_PUBLIC_APP_URL.
 */
export function publicOrigin(req: NextRequest): string {
  return (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, '');
}
