import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import { getSetting } from '@/lib/integration-settings';

/**
 * GET /api/admin/maps-config
 * The Google Maps browser key for the Fleet Map, read at runtime so it can be
 * changed in Admin → Integrations without rebuilding the app.
 */
export const GET = withRoles(['super_admin', 'operations_admin', 'compliance_officer'], async () => {
  const apiKey = await getSetting('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY');
  return NextResponse.json({ success: true, data: { apiKey: apiKey ?? null } });
});
