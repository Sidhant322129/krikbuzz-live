import { describe, expect, it, vi } from 'vitest';
import { pushSubscriptionRequestSchema } from '@krikbuzz/shared';
import type { PushRepository } from '../repositories/push.repository.js';
import {
  buildWicketPushPayload,
  createPushService,
  type WicketPushEventInput,
} from '../services/push.service.js';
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
};

describe('Background wicket push notifications (B2)', () => {
  it('validates HTTPS push endpoints and rejects insecure non-local URLs', () => {
    expect(
      pushSubscriptionRequestSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc123456',
        keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
      }).success,
    ).toBe(true);

    expect(
      pushSubscriptionRequestSchema.safeParse({
        endpoint: 'http://evil.example.com/push',
        keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
      }).success,
    ).toBe(false);
  });

  it('formats non-striker run-outs without attributing wicket to bowler', () => {
    const payload = buildWicketPushPayload(sampleWicket);
    expect(payload.body).toContain('R. Verma run out!');
    expect(payload.body).not.toContain('J. Bumrah');
    expect(payload.body).toContain('112/5');
    expect(payload.url).toBe('/?match=demo#section-live');
  });

  it('deduplicates by match:cycle:seq:subscription and prunes 410 Gone endpoints', async () => {
    const removeByEndpoint = vi.fn().mockResolvedValue(1);
    const repository: PushRepository = {
      upsertSubscription: vi.fn(),
      removeSubscription: vi.fn(),
      removeByEndpoint,
      listAllSubscriptions: vi.fn().mockResolvedValue([
        { id: 's1', userId: 'u1', endpoint: 'https://push.example/1', p256dh: 'p1', auth: 'a1' },
        { id: 's2', userId: 'u2', endpoint: 'https://push.example/2', p256dh: 'p2', auth: 'a2' },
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
    });

    const first = await service.dispatchWicket(sampleWicket);
    expect(first).toEqual({ sent: 1, removed: 1, skipped: 0 });
    expect(removeByEndpoint).toHaveBeenCalledWith('https://push.example/2');

    // Duplicate event is strictly suppressed
    const second = await service.dispatchWicket(sampleWicket);
    expect(second).toEqual({ sent: 0, removed: 0, skipped: 2 });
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
    });
  });
});
