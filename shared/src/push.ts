import { z } from 'zod';

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
];

export function isAllowedPushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (u.protocol === 'https:') {
      return ALLOWED_PUSH_HOST_SUFFIXES.some(
        (suffix) => host === suffix || host.endsWith(`.${suffix}`),
      );
    }
    if (u.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) {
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
    .refine(isAllowedPushEndpoint, 'Push endpoint must use a supported HTTPS push service'),
  matchId: z.string().min(1).max(64).optional(),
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
