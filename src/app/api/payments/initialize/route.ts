import { withAuth, withValidation, withIdempotency } from '@/lib/api-handler';
import { initializePaymentSchema } from '@/lib/schemas';
import { paymentInitialize } from '@/lib/customer-api/payment-initialize';

/** POST /api/payments/initialize: start a Paystack payment and return its checkout URL. */
export const POST = withAuth(withIdempotency(withValidation(initializePaymentSchema, paymentInitialize)));
