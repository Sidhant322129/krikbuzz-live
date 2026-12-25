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
  /** Must remain false for historical replay or backfill events so fans are never spammed. */
  readonly isLive?: boolean;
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
  ): Promise<{ sent: number; removed: number; skipped: number; failed: number }>;
}

const MAX_DEDUPE_KEYS = 500;
const MAX_TRANSIENT_RETRIES = 2;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

/**
 * Pure builder for verified wicket push notification payloads.
 * Opens the exact same-origin Match Time Machine moment URL (`/matches/:matchId/commentary?seq=N`).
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
    url: `/matches/${encodeURIComponent(event.matchId)}/commentary?seq=${event.seq}`,
    tag: `wicket-${event.matchId}-${event.cycleId}-${event.seq}`,
  };
}

function isRetryableStatus(statusCode?: number): boolean {
  return statusCode === 429 || (typeof statusCode === 'number' && statusCode >= 500);
}

/**
 * Background wicket push dispatcher (B2).
 * - Notifies strictly for committed live wickets (never replays/backfill).
 * - Deduplicates by matchId:cycleId:seq:subscriptionId (bounded memory).
 * - Bounded retries (max 2) on transient 429/5xx transport responses.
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
  retryDelayMs?: number;
}): PushService {
  const publicKey = options.vapidPublicKey ?? null;
  const retryDelayMs = options.retryDelayMs ?? 150;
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
    ): Promise<{ sent: number; removed: number; skipped: number; failed: number }> {
      if (!enabled || !options.repository || !options.sender) {
        return { sent: 0, removed: 0, skipped: 0, failed: 0 };
      }
      if (event.isLive === false) {
        return { sent: 0, removed: 0, skipped: 1, failed: 0 };
      }

      const payload = buildWicketPushPayload(event);
      let sent = 0;
      let removed = 0;
      let skipped = 0;
      let failed = 0;

      const subscriptions = await options.repository.listAllSubscriptions();
      for (const sub of subscriptions) {
        const dedupeKey = `${event.matchId}:${event.cycleId}:${event.seq}:${sub.id}`;
        if (sentKeys.has(dedupeKey)) {
          skipped += 1;
          continue;
        }
        rememberKey(dedupeKey);

        let delivered = false;
        let expired = false;
        for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
          try {
            const result = await options.sender.send(sub, payload);
            if (result.ok) {
              delivered = true;
              break;
            }
            if (result.statusCode === 404 || result.statusCode === 410) {
              await options.repository.removeByEndpoint(sub.endpoint);
              removed += 1;
              expired = true;
              break;
            }
            if (!isRetryableStatus(result.statusCode) || attempt === MAX_TRANSIENT_RETRIES) {
              break;
            }
          } catch (err) {
            if (attempt === MAX_TRANSIENT_RETRIES) {
              options.logger.warn('Push notification delivery failed', {
                matchId: event.matchId,
                seq: event.seq,
                attempts: attempt + 1,
                error: err instanceof Error ? err.message : 'Unknown error',
              });
            }
          }
          await sleep(retryDelayMs * 2 ** attempt);
        }

        if (delivered) sent += 1;
        else if (!expired) failed += 1;
      }

      return { sent, removed, skipped, failed };
    },
  };
}
