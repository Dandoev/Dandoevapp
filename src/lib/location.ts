import { z } from 'zod';

/**
 * A one-time location captured with the customer's permission.
 * Optional everywhere: customers who decline permission are never blocked.
 */
export const capturedLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(),
});

export type CapturedLocation = z.infer<typeof capturedLocationSchema>;
