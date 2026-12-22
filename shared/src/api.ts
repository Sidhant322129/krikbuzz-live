import { z } from 'zod';

/**
 * Exact response contract for GET /api/health.
 * Uses z.strictObject (Zod v4) so unexpected extra keys are rejected by clients and tests.
 */
export const healthResponseSchema = z.strictObject({
  status: z.literal('ok'),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

/**
 * Standard error response returned by backend JSON error handlers.
 */
export const apiErrorResponseSchema = z.object({
  error: z.string(),
  requestId: z.string().optional(),
  details: z.unknown().optional(),
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

/**
 * Type guard verifying an unknown payload strictly matches GET /api/health.
 */
export function isHealthResponse(value: unknown): value is HealthResponse {
  return healthResponseSchema.safeParse(value).success;
}
