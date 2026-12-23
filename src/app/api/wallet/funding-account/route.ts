import { withAuth } from '@/lib/api-handler';
import { fundingAccountGet } from '@/lib/customer-api/funding-account';

export const GET = withAuth(fundingAccountGet);
