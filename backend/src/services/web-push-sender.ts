import type { WicketPushPayload } from '@krikbuzz/shared';
import type { StoredPushSubscription } from '../repositories/push.repository.js';
import type { Logger } from '../utils/logger.js';
import type { PushSender } from './push.service.js';

interface WebPushModule {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: { TTL?: number },
  ): Promise<{ statusCode: number }>;
}

/**
 * Loads the maintained `web-push` library only when VAPID keys & subject are configured.
 * Returns null cleanly when unconfigured or when the optional package is not installed,
 * keeping Web Push honestly disabled with zero hand-rolled encryption.
 */
export async function createOptionalWebPushSender(options: {
  vapidPublicKey?: string;
  vapidPrivateKey?: string;
  vapidSubject?: string;
  logger: Logger;
}): Promise<PushSender | null> {
  if (!options.vapidPublicKey || !options.vapidPrivateKey || !options.vapidSubject) {
    return null;
  }

  try {
    const moduleName = 'web-push';
    const imported = (await import(moduleName)) as {
      default?: WebPushModule;
    } & Partial<WebPushModule>;
    const webPush: WebPushModule | null =
      imported.default && typeof imported.default.sendNotification === 'function'
        ? imported.default
        : typeof imported.sendNotification === 'function' &&
            typeof imported.setVapidDetails === 'function'
          ? (imported as WebPushModule)
          : null;

    if (!webPush) {
      options.logger.warn('web-push module loaded without expected API; push alerts disabled');
      return null;
    }

    webPush.setVapidDetails(options.vapidSubject, options.vapidPublicKey, options.vapidPrivateKey);

    return {
      async send(
        subscription: StoredPushSubscription,
        payload: WicketPushPayload,
      ): Promise<{ ok: boolean; statusCode?: number }> {
        try {
          const res = await webPush.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            JSON.stringify(payload),
            { TTL: 120 },
          );
          return { ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode };
        } catch (err) {
          const statusCode =
            err && typeof err === 'object' && 'statusCode' in err
              ? Number((err as { statusCode?: unknown }).statusCode)
              : undefined;
          return {
            ok: false,
            ...(Number.isFinite(statusCode) ? { statusCode } : {}),
          };
        }
      },
    };
  } catch {
    options.logger.warn(
      'Optional package "web-push" is not installed; wicket push alerts remain disabled',
    );
    return null;
  }
}
