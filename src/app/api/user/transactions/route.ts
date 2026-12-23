import { withAuth } from '@/lib/api-handler';
import { transactionsGet } from '@/lib/customer-api/transactions';

export const GET = withAuth(transactionsGet);
