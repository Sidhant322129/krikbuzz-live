import { describe, expect, it, vi } from 'vitest';
import { createRedisRealtimeBridge, parseRemoteRedisEnvelope } from '../realtime/redis-bridge.js';
import { createLogger } from '../utils/logger.js';

describe('Redis Pub/Sub cross-instance bridge (G1)', () => {
  it('filters out own-instance echoes and malformed envelopes', () => {
    const ball = {
      type: 'ball',
      matchId: 'demo',
      seq: 42,
      cycleId: 'c1',
      inningsNumber: 1,
      overNumber: 6,
      deliveryIndex: 1,
      legalBallCount: 1,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'b1',
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'none',
      totalRuns: 4,
      isLegalDelivery: true,
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      bowledAt: '2026-12-23T00:00:00.000Z',
      replayed: false,
    };

    // Echo from same instance -> dropped
    const sameOrigin = JSON.stringify({
      version: 1,
      originInstanceId: 'inst-a',
      kind: 'ball',
      payload: ball,
    });
    expect(parseRemoteRedisEnvelope(sameOrigin, 'inst-a')).toBeNull();

    // Wrong envelope version -> dropped
    expect(
      parseRemoteRedisEnvelope(
        JSON.stringify({ version: 2, originInstanceId: 'inst-a', kind: 'ball', payload: ball }),
        'inst-b',
      ),
    ).toBeNull();

    // Event from another instance -> accepted
    const accepted = parseRemoteRedisEnvelope(sameOrigin, 'inst-b');
    expect(accepted).not.toBeNull();
    expect(accepted?.kind).toBe('ball');
    expect(accepted?.originInstanceId).toBe('inst-a');

    // Malformed / invalid payloads -> dropped
    expect(parseRemoteRedisEnvelope('not-json', 'inst-b')).toBeNull();
    expect(parseRemoteRedisEnvelope(JSON.stringify({ kind: 'ball' }), 'inst-b')).toBeNull();
  });

  it('degrades to a safe no-op bridge when REDIS_URL is unset', async () => {
    const onRemoteBall = vi.fn();
    const onRemoteMatchEvent = vi.fn();
    const bridge = await createRedisRealtimeBridge({
      logger: createLogger('silent'),
      onRemoteBall,
      onRemoteMatchEvent,
    });

    expect(bridge.isConnected).toBe(false);
    await expect(
      bridge.publishMatchEvent({
        type: 'leaderboard_updated',
        matchId: 'demo',
        cycleId: 'c1',
        entries: [],
      }),
    ).resolves.toBeUndefined();
    await bridge.close();
    expect(onRemoteBall).not.toHaveBeenCalled();
    expect(onRemoteMatchEvent).not.toHaveBeenCalled();
  });
});
