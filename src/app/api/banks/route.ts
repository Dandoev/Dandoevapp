import { withAuth } from '@/lib/api-handler';
import { banksGet } from '@/lib/customer-api/banks';

export const GET = withAuth(banksGet);
