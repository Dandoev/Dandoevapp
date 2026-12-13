import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import { guarantorProofsWaiting } from '@/lib/compliance';

/** GET /api/admin/compliance/guarantor-proofs: guarantors' proofs of address waiting for a check. */
export const GET = withRoles(['super_admin', 'compliance_officer', 'finance_admin'], async () => {
  return NextResponse.json({ success: true, data: await guarantorProofsWaiting() });
});
