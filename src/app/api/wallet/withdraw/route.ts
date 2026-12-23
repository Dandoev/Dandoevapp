import { withAuth } from '@/lib/api-handler';
import { withdrawGet, withdrawPost } from '@/lib/customer-api/wallet-withdraw';

export const GET = withAuth(withdrawGet);
export const POST = withAuth(withdrawPost);
