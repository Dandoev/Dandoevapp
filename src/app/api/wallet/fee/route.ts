import { withAuth } from '@/lib/api-handler';
import { walletFeeGet } from '@/lib/customer-api/wallet-fee';

export const GET = withAuth(walletFeeGet);
