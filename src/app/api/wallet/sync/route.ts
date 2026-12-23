import { withAuth } from '@/lib/api-handler';
import { walletSyncPost } from '@/lib/customer-api/wallet-sync';

export const POST = withAuth(walletSyncPost);
