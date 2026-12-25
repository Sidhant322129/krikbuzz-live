import { describe, expect, it, vi } from 'vitest';
import { pushSubscriptionRequestSchema } from '@krikbuzz/shared';
import type { PushRepository } from '../repositories/push.repository.js';
import {
  buildWicketPushPayload,
  createPushService,
  type WicketPushEventInput,
} from '../services/push.service.js';
import { createOptionalWebPushSender } from '../services/web-push-sender.js';
import { createPushRepository } from '../repositories/push.repository.js';
import type { PgPool } from '../db/pool.js';
import { createLogger } from '../utils/logger.js';

const sampleWicket: WicketPushEventInput = {
  matchId: 'demo',
  cycleId: 'cycle-1',
  seq: 88,
  inningsNumber: 1,
  overNumber: 14,
  legalBallCount: 3,
  totalRuns: 112,
  wickets: 5,
  wicketType: 'run_out',
  dismissedPlayerName: 'R. Verma',
  bowlerName: 'J. Bumrah',
  isLive: true,
};

describe('Background wicket push notifications (B2)', () => {
  it('validates supported HTTPS push services and rejects insecure or arbitrary URLs', () => {
    expect(
      pushSubscriptionRequestSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc123456',
        keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
      }).success,
    ).toBe(true);

    expect(
      pushSubscriptionRequestSchema.safeParse({
        endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc',
        keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
      }).success,
    ).toBe(true);

    expect(
      pushSubscriptionRequestSchema.safeParse({
        endpoint: 'http://evil.example.com/push',
        keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
      }).success,
    ).toBe(false);

    expect(
      pushSubscriptionRequestSchema.safeParse({
        endpoint: 'https://internal.evil.example.com/ssrf',
        keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
      }).success,
    ).toBe(false);
  });

  it('formats non-striker run-outs without attributing wicket to bowler and links exact moment', () => {
    const payload = buildWicketPushPayload(sampleWicket);
    expect(payload.body).toContain('R. Verma run out!');
    expect(payload.body).not.toContain('J. Bumrah');
    expect(payload.body).toContain('112/5');
    expect(payload.url).toBe('/matches/demo/commentary?seq=88');
  });

  it('deduplicates by match:cycle:seq:subscription and prunes 410 Gone endpoints', async () => {
    const removeByEndpoint = vi.fn().mockResolvedValue(1);
    const repository: PushRepository = {
      upsertSubscription: vi.fn(),
      removeSubscription: vi.fn(),
      removeByEndpoint,
      listAllSubscriptions: vi.fn().mockResolvedValue([
        {
          id: 's1',
          userId: 'u1',
          endpoint: 'https://fcm.googleapis.com/1',
          p256dh: 'p1',
          auth: 'a1',
        },
        {
          id: 's2',
          userId: 'u2',
          endpoint: 'https://fcm.googleapis.com/2',
          p256dh: 'p2',
          auth: 'a2',
        },
      ]),
    };

    const send = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, statusCode: 201 })
      .mockResolvedValueOnce({ ok: false, statusCode: 410 });

    const service = createPushService({
      repository,
      sender: { send },
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      logger: createLogger('silent'),
      retryDelayMs: 1,
    });

    const first = await service.dispatchWicket(sampleWicket);
    expect(first).toEqual({ sent: 1, removed: 1, skipped: 0, failed: 0 });
    expect(removeByEndpoint).toHaveBeenCalledWith('https://fcm.googleapis.com/2');

    // Duplicate event is strictly suppressed
    const second = await service.dispatchWicket(sampleWicket);
    expect(second).toEqual({ sent: 0, removed: 0, skipped: 2, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('retries transient 503 responses within bounded attempts and skips replay events', async () => {
    const repository: PushRepository = {
      upsertSubscription: vi.fn(),
      removeSubscription: vi.fn(),
      removeByEndpoint: vi.fn(),
      listAllSubscriptions: vi.fn().mockResolvedValue([
        {
          id: 's1',
          userId: 'u1',
          endpoint: 'https://fcm.googleapis.com/1',
          p256dh: 'p1',
          auth: 'a1',
        },
      ]),
    };
    const send = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, statusCode: 503 })
      .mockResolvedValueOnce({ ok: true, statusCode: 201 });

    const service = createPushService({
      repository,
      sender: { send },
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      logger: createLogger('silent'),
      retryDelayMs: 1,
    });

    expect(await service.dispatchWicket({ ...sampleWicket, isLive: false })).toEqual({
      sent: 0,
      removed: 0,
      skipped: 1,
      failed: 0,
    });
    expect(send).not.toHaveBeenCalled();

    const res = await service.dispatchWicket(sampleWicket);
    expect(res).toEqual({ sent: 1, removed: 0, skipped: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('degrades safely to disabled when VAPID keys are missing', async () => {
    const service = createPushService({
      repository: null,
      sender: null,
      logger: createLogger('silent'),
    });
    expect(service.enabled).toBe(false);
    expect(await service.dispatchWicket(sampleWicket)).toEqual({
      sent: 0,
      removed: 0,
      skipped: 0,
      failed: 0,
    });
  });

  it('loads installed web-push v4 sender with ephemeral VAPID keys and omits sender when unconfigured or missing subject', async () => {
    const logger = createLogger('silent');
    expect(await createOptionalWebPushSender({ logger })).toBeNull();

    const wp = (await import('web-push')) as {
      generateVAPIDKeys: () => { publicKey: string; privateKey: string };
    };
    const keys = wp.generateVAPIDKeys();
    // Keys without owner-supplied VAPID_SUBJECT must remain disabled.
    expect(
      await createOptionalWebPushSender({
        vapidPublicKey: keys.publicKey,
        vapidPrivateKey: keys.privateKey,
        logger,
      }),
    ).toBeNull();

    const sender = await createOptionalWebPushSender({
      vapidPublicKey: keys.publicKey,
      vapidPrivateKey: keys.privateKey,
      vapidSubject: 'mailto:test@krikbuzz.example',
      logger,
    });
    expect(sender).not.toBeNull();
    expect(typeof sender?.send).toBe('function');
  });

  it('scopes unsubscribe DELETE queries to authenticated userId ownership', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const fakePool = {
      query: vi.fn(async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return { rowCount: 1, rows: [] };
      }),
    } as unknown as PgPool;

    const repo = createPushRepository(fakePool);
    const removed = await repo.removeSubscription('user-a', 'https://fcm.googleapis.com/sub-1');
    expect(removed).toBe(1);
    expect(calls[0]?.sql).toContain('WHERE user_id = $1 AND endpoint = $2');
    expect(calls[0]?.params).toEqual(['user-a', 'https://fcm.googleapis.com/sub-1']);
  });
});
