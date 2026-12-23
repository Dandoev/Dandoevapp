import { withAuth } from '@/lib/api-handler';
import { paymentVerifyGet } from '@/lib/customer-api/payment-verify';

export const GET = withAuth(paymentVerifyGet);
