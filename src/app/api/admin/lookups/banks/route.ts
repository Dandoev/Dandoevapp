import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import { lookupBanks } from '@/lib/mono-lookups';
import logger from '@/lib/logger';

/** GET /api/admin/lookups/banks : banks Mono can check an account number with. */
export const GET = withRoles(['super_admin'], async () => {
  try {
    return NextResponse.json({ success: true, data: await lookupBanks() });
  } catch (error) {
    logger.error({ error: (error as Error).message }, 'Mono bank list failed');
    return NextResponse.json({ error: 'Mono could not return the list of banks. Try again in a minute.' }, { status: 502 });
  }
});
