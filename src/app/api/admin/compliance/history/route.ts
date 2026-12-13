import { NextRequest, NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import { complianceHistory } from '@/lib/compliance';

/** GET /api/admin/compliance/history?days=30: every finished check, newest first. */
export const GET = withRoles(['super_admin', 'compliance_officer'], async (req: NextRequest) => {
  const days = Math.min(365, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 30));
  return NextResponse.json({ success: true, data: await complianceHistory(days) });
});
