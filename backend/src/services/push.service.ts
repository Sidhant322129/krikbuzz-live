import type { WicketPushPayload, WicketType } from '@krikbuzz/shared';
import type { Logger } from '../utils/logger.js';
import type { PushRepository, StoredPushSubscription } from '../repositories/push.repository.js';

export interface WicketPushEventInput {
  readonly matchId: string;
  readonly cycleId: string;
  readonly seq: number;
  readonly inningsNumber: number;
  readonly overNumber: number;
  readonly legalBallCount: number;
  readonly totalRuns: number;
  readonly wickets: number;
  readonly wicketType: WicketType | null;
  readonly dismissedPlayerName: string;
  readonly bowlerName: string;
}

export interface PushSender {
  send(
    subscription: StoredPushSubscription,
    payload: WicketPushPayload,
  ): Promise<{ ok: boolean; statusCode?: number }>;
}

export interface PushService {
  readonly enabled: boolean;
  readonly publicKey: string | null;
  dispatchWicket(
    event: WicketPushEventInput,
  ): Promise<{ sent: number; removed: number; skipped: number }>;
}

const MAX_DEDUPE_KEYS = 500;

/**
 * Pure builder for verified wicket push notification payloads.
 * Handles non-striker run-outs accurately without crediting the bowler.
 */
export function buildWicketPushPayload(event: WicketPushEventInput): WicketPushPayload {
  const overLabel = `${event.overNumber}.${event.legalBallCount}`;
  const isRunOut = event.wicketType === 'run_out';
  const body = isRunOut
    ? `${overLabel}: ${event.dismissedPlayerName} run out! Score: ${event.totalRuns}/${event.wickets} (I${event.inningsNumber}).`
    : `${overLabel}: ${event.dismissedPlayerName} out (${event.wicketType ?? 'wicket'}) b ${event.bowlerName}. Score: ${event.totalRuns}/${event.wickets} (I${event.inningsNumber}).`;

  return {
    title: 'WICKET! — Krikbuzz Live',
    body,
    url: `/?match=${encodeURIComponent(event.matchId)}#section-live`,
    tag: `wicket-${event.matchId}-${event.cycleId}-${event.seq}`,
  };
}

/**
 * Background wicket push dispatcher (B2).
 * - Deduplicates by matchId:cycleId:seq:subscriptionId (bounded memory).
 * - Never logs endpoints, auth secrets, or VAPID private keys.
 * - Deletes expired subscriptions automatically on HTTP 404 / 410 Gone.
 * - Gracefully degrades to disabled when VAPID keys or transport sender are unset.
 */
export function createPushService(options: {
  repository: PushRepository | null;
  sender?: PushSender | null;
  vapidPublicKey?: string;
  vapidPrivateKey?: string;
  logger: Logger;
}): PushService {
  const publicKey = options.vapidPublicKey ?? null;
  const enabled = Boolean(
    options.repository && options.sender && options.vapidPublicKey && options.vapidPrivateKey,
  );
  const sentKeys = new Set<string>();

  const rememberKey = (key: string) => {
    sentKeys.add(key);
    if (sentKeys.size > MAX_DEDUPE_KEYS) {
      const oldest = sentKeys.values().next().value;
      if (oldest) sentKeys.delete(oldest);
    }
  };

  return {
    enabled,
    publicKey,

    async dispatchWicket(
      event: WicketPushEventInput,
    ): Promise<{ sent: number; removed: number; skipped: number }> {
      if (!enabled || !options.repository || !options.sender) {
        return { sent: 0, removed: 0, skipped: 0 };
      }

      const payload = buildWicketPushPayload(event);
      let sent = 0;
      let removed = 0;
      let skipped = 0;

      const subscriptions = await options.repository.listAllSubscriptions();
      for (const sub of subscriptions) {
        const dedupeKey = `${event.matchId}:${event.cycleId}:${event.seq}:${sub.id}`;
        if (sentKeys.has(dedupeKey)) {
          skipped += 1;
          continue;
        }
        rememberKey(dedupeKey);

        try {
          const result = await options.sender.send(sub, payload);
          if (result.ok) {
            sent += 1;
          } else if (result.statusCode === 404 || result.statusCode === 410) {
            await options.repository.removeByEndpoint(sub.endpoint);
            removed += 1;
          }
        } catch (err) {
          options.logger.warn('Push notification delivery failed', {
            matchId: event.matchId,
            seq: event.seq,
            error: err instanceof Error ? err.message : 'Unknown error',
          });
        }
      }

      return { sent, removed, skipped };
    },
  };
}
