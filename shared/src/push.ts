import { z } from 'zod';

function isValidPushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export const pushSubscriptionRequestSchema = z.strictObject({
  endpoint: z
    .string()
    .min(10)
    .max(2048)
    .refine(isValidPushEndpoint, 'Push endpoint must use HTTPS'),
  keys: z.strictObject({
    p256dh: z.string().min(16).max(512),
    auth: z.string().min(8).max(256),
  }),
});

export type PushSubscriptionRequest = z.infer<typeof pushSubscriptionRequestSchema>;

export const pushUnsubscribeRequestSchema = z.strictObject({
  endpoint: z.string().min(1).max(2048).optional(),
});

export type PushUnsubscribeRequest = z.infer<typeof pushUnsubscribeRequestSchema>;

export interface PushConfigResponse {
  readonly enabled: boolean;
  readonly publicKey: string | null;
}

export interface WicketPushPayload {
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly tag: string;
}
