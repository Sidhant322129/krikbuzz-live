import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type {
  MatchRepository,
  MatchSummary,
  PersistedBall,
} from '../repositories/match.repository.js';
import { createMatchSimulatorService } from '../services/simulator.service.js';
import { createLogger } from '../utils/logger.js';

const silentLogger = createLogger('silent');

describe('MatchSimulatorService lifecycle & reliability', () => {
  it('runs autonomously without users, emits onCommitted only when applied, and stops gracefully', async () => {
    const onCommitted = vi.fn();
    let seq = 0;

    const runTick = vi.fn(async () => {
      seq += 1;
      return { applied: true, seq };
    });

    const sim = createMatchSimulatorService({
      enabled: true,
      intervalMs: 60,
      matchId: 'demo',
      logger: silentLogger,
      runTick,
      onCommitted,
    });

    sim.start();
    expect(sim.isRunning()).toBe(true);

    await new Promise((r) => setTimeout(r, 170));
    await sim.stop();

    expect(sim.isRunning()).toBe(false);
    expect(runTick).toHaveBeenCalled();
    expect(onCommitted).toHaveBeenCalled();
    const callsAfterStop = runTick.mock.calls.length;
    await new Promise((r) => setTimeout(r, 120));
    expect(runTick.mock.calls.length).toBe(callsAfterStop);
  });

  it('skips post-commit notification when another instance already processed the tick', async () => {
    const onCommitted = vi.fn();
    const sim = createMatchSimulatorService({
      enabled: false,
      intervalMs: 60,
      matchId: 'demo',
      logger: silentLogger,
      runTick: async () => ({ applied: false, reason: 'not_due' }),
      onCommitted,
    });

    const res = await sim.triggerManual('demo');
    expect(res).toEqual({ applied: false, reason: 'not_due' });
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it('applies exponential backoff on transient failures and recovers cleanly', async () => {
    let attempts = 0;
    const sim = createMatchSimulatorService({
      enabled: true,
      intervalMs: 50,
      maxBackoffMs: 200,
      matchId: 'demo',
      logger: silentLogger,
      runTick: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('transient DB timeout');
        return { applied: true, seq: attempts };
      },
    });

    sim.start();
    await new Promise((r) => setTimeout(r, 260));
    await sim.stop();

    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(sim.getConsecutiveFailures()).toBe(0);
    const status = sim.getStatus();
    expect(status.totalCommitted).toBeGreaterThanOrEqual(1);
    expect(status.lastSuccessAt).not.toBeNull();
    expect(status.lastCommittedSeq).toBeGreaterThanOrEqual(2);
    expect(status.stalled).toBe(false);
  });

  it('tracks freshness degradation and gaps above threshold in getStatus()', async () => {
    let seq = 0;
    const sim = createMatchSimulatorService({
      enabled: true,
      intervalMs: 40,
      stallThresholdMs: 120,
      gapThresholdMs: 25,
      matchId: 'demo',
      logger: silentLogger,
      runTick: async () => {
        seq += 1;
        return { applied: true, seq };
      },
    });

    await sim.triggerManual('demo');
    await new Promise((r) => setTimeout(r, 45));
    await sim.triggerManual('demo');

    const status = sim.getStatus();
    expect(status.totalCommitted).toBe(2);
    expect(status.gapsOverThreshold).toBeGreaterThanOrEqual(1);
    expect(status.maxObservedGapMs).toBeGreaterThanOrEqual(25);
  });

  it('records lease, DB, tick p95, wake-lag timing diagnostics and honors short not_due retryAfterMs', async () => {
    let calls = 0;
    const sim = createMatchSimulatorService({
      enabled: true,
      intervalMs: 100,
      matchId: 'demo',
      logger: silentLogger,
      runTick: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            applied: false,
            reason: 'not_due',
            retryAfterMs: 20,
            leaseWaitMs: 3,
            dbDurationMs: 14,
          };
        }
        return {
          applied: true,
          seq: 1,
          leaseWaitMs: 0,
          dbDurationMs: 18,
        };
      },
    });

    sim.start();
    await new Promise((r) => setTimeout(r, 190));
    await sim.stop();

    const status = sim.getStatus();
    expect(status.notDueRetries).toBeGreaterThanOrEqual(1);
    expect(status.totalCommitted).toBeGreaterThanOrEqual(1);
    expect(status.maxLeaseWaitMs).toBe(3);
    expect(status.maxDbMs).toBeGreaterThanOrEqual(14);
    expect(status.p95TickDurationMs).toBeGreaterThanOrEqual(0);
    expect(status.lastWakeLagMs).not.toBeNull();
  });

  it('schedules the exact 15ms not_due retry via setTimeout instead of clamping to 50ms', async () => {
    vi.useFakeTimers();
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    try {
      let calls = 0;
      const sim = createMatchSimulatorService({
        enabled: true,
        intervalMs: 2500,
        matchId: 'demo',
        logger: silentLogger,
        runTick: async () => {
          calls += 1;
          if (calls === 1) return { applied: false, reason: 'not_due', retryAfterMs: 15 };
          if (calls === 2) return { applied: false, reason: 'not_due', retryAfterMs: 5 };
          return { applied: true, seq: 1 };
        },
      });

      sim.start();
      await vi.advanceTimersByTimeAsync(2500); // call 1 -> schedules 15ms
      await vi.advanceTimersByTimeAsync(15); // call 2 -> retryAfterMs 5 clamps to 15ms
      await vi.advanceTimersByTimeAsync(15); // call 3 -> applied true
      await sim.stop();

      expect(calls).toBe(3);
      const delays = timeoutSpy.mock.calls.map((c) => Number(c[1]));
      expect(delays).toContain(15);
      expect(delays.filter((d) => d === 15).length).toBeGreaterThanOrEqual(2);
      expect(sim.getStatus().notDueRetries).toBe(2);
      expect(sim.getStatus().totalCommitted).toBe(1);
    } finally {
      timeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('GET /api/matches/:id/scorecard', () => {
  it('returns consistent scorecard with integer lastSeq and 404 for unknown match', async () => {
    const summary: MatchSummary = {
      id: 'demo',
      title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
      status: 'live',
      isDemo: true,
      oversPerInnings: 20,
      lastSeq: 12,
      currentCycleId: randomUUID(),
      cycleNumber: 1,
      inningsNumber: 1,
      totalRuns: 21,
      wickets: 1,
      legalBalls: 12,
      overs: '2.0',
      runRate: 10.5,
    };

    const ball: PersistedBall = {
      id: randomUUID(),
      matchId: 'demo',
      matchCycleId: summary.currentCycleId!,
      inningsId: randomUUID(),
      inningsNumber: 1,
      seq: 12,
      overNumber: 1,
      deliveryIndex: 6,
      legalBallCount: 6,
      strikerId: 'H1',
      nonStrikerId: 'H2',
      bowlerId: 'A2',
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'none',
      secondaryExtraType: 'none',
      secondaryExtraRuns: 0,
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      boundaryType: 'four',
      freeHitDelivery: false,
      isLegalDelivery: true,
      bowledAt: new Date().toISOString(),
    };

    const matchRepository: MatchRepository = {
      async listMatches() {
        return [summary];
      },
      async getMatchById(id) {
        return id === 'demo' ? summary : null;
      },
      async getBallsSince() {
        return [ball];
      },
      async persistBallAtomically() {
        throw new Error('unused');
      },
    };

    const app = createApp({
      nodeEnv: 'test',
      logger: silentLogger,
      matchRepository,
      userRepository: null,
    });

    const ok = await request(app).get('/api/matches/demo/scorecard');
    expect(ok.status).toBe(200);
    expect(ok.body.matchId).toBe('demo');
    expect(ok.body.lastSeq).toBe(12);
    expect(typeof ok.body.lastSeq).toBe('number');
    expect(ok.body.overs).toBe('2.0');
    expect(ok.body.remainingLegalBalls).toBe(108);
    expect(ok.body.recentBalls).toHaveLength(1);

    const missing = await request(app).get('/api/matches/unknown/scorecard');
    expect(missing.status).toBe(404);
  });
});
