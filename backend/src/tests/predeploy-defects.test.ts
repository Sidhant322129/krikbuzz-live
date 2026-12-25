import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommentaryRepository, CommentaryRow } from '../repositories/commentary.repository.js';
import type { CommentaryService } from '../services/ai/commentary.service.js';
import {
  validateCommentaryText,
  type CommentaryContext,
} from '../services/ai/commentary.service.js';
import { createCommentaryWorker } from '../services/ai/commentary-worker.js';
import { createCommentaryService } from '../services/ai/commentary.service.js';
import { AiQuotaManager } from '../services/ai/ai.quota.js';
import { createModerationService } from '../services/ai/moderation.service.js';
import { createLogger } from '../utils/logger.js';

const ARUN_RAVI_DOT: CommentaryContext = {
  matchId: 'demo',
  cycleId: 'c1',
  seq: 1,
  inningsNumber: 1,
  overNumber: 0,
  legalBallCount: 1,
  batterName: 'Arun',
  bowlerName: 'Ravi',
  batterRuns: 0,
  extraRuns: 0,
  extraType: 'none',
  totalRuns: 0,
  isWicket: false,
  wicketType: null,
  boundaryType: 'none',
  freeHitDelivery: false,
};

function makePendingRow(seq: number, bowledAtMs: number): CommentaryRow {
  return {
    seq: String(seq),
    match_id: 'demo',
    match_cycle_id: 'c1',
    innings_number: 1,
    over_number: Math.floor((seq - 1) / 6),
    legal_ball_count: ((seq - 1) % 6) + 1,
    batter_runs: 0,
    extra_runs: 0,
    extra_type: 'none',
    total_runs: 0,
    is_wicket: false,
    wicket_type: null,
    dismissed_player_name: null,
    boundary_type: 'none',
    free_hit_delivery: false,
    bowled_at: new Date(bowledAtMs),
    striker_name: 'Arun',
    bowler_name: 'Ravi',
    commentary_text: null,
    status: 'pending',
    source: 'none',
    model_name: null,
    error_code: null,
  };
}

describe('Defect 1 regression: CommentaryWorker respects batchSize & maxWaitMs across polling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('batches 24 deliveries at 2500ms intervals into exactly 4 calls of 6 (NOT 24 calls)', async () => {
    vi.useFakeTimers();
    const pendingQueue: CommentaryRow[] = [];

    const repo: CommentaryRepository = {
      getPendingBacklogState: vi.fn(async () => ({
        pendingCount: pendingQueue.length,
        oldestPendingAgeMs:
          pendingQueue.length > 0
            ? Math.max(0, Date.now() - pendingQueue[0]!.bowled_at.getTime())
            : 0,
      })),
      claimPendingCommentary: vi.fn(async (_matchId, limit = 6) => {
        return pendingQueue.splice(0, limit);
      }),
      saveCommentaryBySeq: vi.fn(async () => true),
      listPendingCommentary: vi.fn(async () => pendingQueue),
      listCommentary: vi.fn(async () => ({
        matchId: 'demo',
        cycleId: 'c1',
        items: [],
        nextBeforeSeq: null,
      })),
      getCommentaryCoverageStats: vi.fn(async () => ({
        total: 24,
        pending: pendingQueue.length,
        generated: 24 - pendingQueue.length,
        fallback: 0,
        failed: 0,
        missing: 0,
        oldestPendingAgeMs: 0,
        aiCoveragePct: 100,
      })),
      getPlayerNames: vi.fn(async () => new Map()),
    };

    const generateForBatch = vi.fn(async (ctxs: readonly CommentaryContext[]) => {
      const m = new Map();
      for (const c of ctxs) {
        m.set(c.seq, {
          text: `Dot ball from ${c.bowlerName} to ${c.batterName}.`,
          source: 'ai' as const,
          status: 'generated' as const,
          modelName: 'mock',
          errorCode: null,
          providerInvoked: true,
          providerAttempts: 1,
          providerSucceeded: true,
          providerLatencyMs: 85,
          quotaRejected: false,
        });
      }
      return m;
    });
    const generateForDelivery = vi.fn(async (c: CommentaryContext) => ({
      text: `Dot ball from ${c.bowlerName} to ${c.batterName}.`,
      source: 'ai' as const,
      status: 'generated' as const,
      modelName: 'mock',
      errorCode: null,
    }));

    const svc: CommentaryService = { generateForBatch, generateForDelivery };
    const worker = createCommentaryWorker({
      matchId: 'demo',
      repository: repo,
      service: svc,
      logger: createLogger('silent'),
      batchSize: 6,
      maxWaitMs: 16_000,
      pollIntervalMs: 1000,
    });

    worker.start();

    for (let i = 1; i <= 24; i++) {
      pendingQueue.push(makePendingRow(i, Date.now()));
      worker.notifyNewBall();
      await vi.advanceTimersByTimeAsync(2500);
    }

    // Allow final batch tick to finish cleanly
    await vi.advanceTimersByTimeAsync(500);
    await worker.stop();

    const metrics = worker.getMetrics();
    expect(generateForDelivery).toHaveBeenCalledTimes(0);
    expect(generateForBatch).toHaveBeenCalledTimes(4);
    expect(metrics.providerRequests).toBe(4);
    expect(metrics.providerAttempts).toBe(4);
    expect(metrics.providerSuccesses).toBe(4);
    expect(metrics.quotaRejections).toBe(0);
    expect(metrics.avgGenerationLatencyMs).toBe(85);
    expect(metrics.maxGenerationLatencyMs).toBe(85);
    expect(metrics.batchSizes).toEqual([6, 6, 6, 6]);
    expect(metrics.totalGenerated).toBe(24);
    expect(metrics.totalFallback).toBe(0);
    expect(metrics.aiCoveragePct).toBe(100);
    expect(pendingQueue).toHaveLength(0);
  });

  it('flushes a partial batch of 2 balls only after maxWaitMs expires', async () => {
    vi.useFakeTimers();
    const pendingQueue: CommentaryRow[] = [];

    const repo: CommentaryRepository = {
      getPendingBacklogState: vi.fn(async () => ({
        pendingCount: pendingQueue.length,
        oldestPendingAgeMs:
          pendingQueue.length > 0
            ? Math.max(0, Date.now() - pendingQueue[0]!.bowled_at.getTime())
            : 0,
      })),
      claimPendingCommentary: vi.fn(async (_matchId, limit = 6) => pendingQueue.splice(0, limit)),
      saveCommentaryBySeq: vi.fn(async () => true),
      listPendingCommentary: vi.fn(async () => []),
      listCommentary: vi.fn(async () => ({
        matchId: 'demo',
        cycleId: 'c1',
        items: [],
        nextBeforeSeq: null,
      })),
      getCommentaryCoverageStats: vi.fn(async () => ({
        total: 2,
        pending: pendingQueue.length,
        generated: 2 - pendingQueue.length,
        fallback: 0,
        failed: 0,
        missing: 0,
        oldestPendingAgeMs: 0,
        aiCoveragePct: 100,
      })),
      getPlayerNames: vi.fn(async () => new Map()),
    };

    const generateForBatch = vi.fn(async (ctxs: readonly CommentaryContext[]) => {
      const m = new Map();
      for (const c of ctxs) {
        m.set(c.seq, {
          text: `Dot ball from ${c.bowlerName} to ${c.batterName}.`,
          source: 'ai' as const,
          status: 'generated' as const,
          modelName: 'mock',
          errorCode: null,
          providerInvoked: true,
          providerAttempts: 1,
          providerSucceeded: true,
          providerLatencyMs: 85,
          quotaRejected: false,
        });
      }
      return m;
    });

    const worker = createCommentaryWorker({
      matchId: 'demo',
      repository: repo,
      service: { generateForBatch, generateForDelivery: vi.fn() },
      logger: createLogger('silent'),
      batchSize: 6,
      maxWaitMs: 16_000,
      pollIntervalMs: 1000,
    });

    worker.start();
    pendingQueue.push(makePendingRow(1, Date.now()));
    worker.notifyNewBall();
    await vi.advanceTimersByTimeAsync(2500);
    pendingQueue.push(makePendingRow(2, Date.now()));
    worker.notifyNewBall();

    // At 10s total elapsed (< 16s maxWaitMs), partial batch MUST still be waiting
    await vi.advanceTimersByTimeAsync(7500);
    expect(generateForBatch).toHaveBeenCalledTimes(0);

    // Past 16s total elapsed, partial batch flushes cleanly once
    await vi.advanceTimersByTimeAsync(7000);
    expect(generateForBatch).toHaveBeenCalledTimes(1);
    expect(worker.getMetrics().batchSizes).toEqual([2]);
    await worker.stop();
  });
});

describe('Defect 2 regression: strict dot-ball factual commentary validation', () => {
  it('rejects all four verified invalid dot-ball outputs', () => {
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Arun is out!')).toBe('contradicted_wicket');
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Arun scores a century!')).toBe(
      'invented_milestone',
    );
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Vijay defends a dot ball from Raj.')).toBe(
      'invented_player',
    );
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Arun smashes it over midwicket for 6!')).toBe(
      'unsupported_shot_direction',
    );
  });

  it('rejects numeric boundary contradiction even without shot direction wording', () => {
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Arun smashes it for 6!')).toBe(
      'contradicted_boundary',
    );
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Arun hits a 4!')).toBe('contradicted_boundary');
  });

  it('preserves concise valid grounded dot-ball commentary', () => {
    expect(validateCommentaryText(ARUN_RAVI_DOT, 'Dot ball, Ravi keeps Arun quiet.')).toBeNull();
    expect(
      validateCommentaryText(ARUN_RAVI_DOT, 'Arun defends a tidy dot ball off Ravi.'),
    ).toBeNull();
  });
});

describe('Defect 4 regression: distributed async AI quota hook', () => {
  it('moderationService awaits quotaManager.tryConsumeAsync when attached', async () => {
    const quotaManager = new AiQuotaManager();
    const tryConsumeAsync = vi.fn(async () => false);
    quotaManager.tryConsumeAsync = tryConsumeAsync;

    const svc = createModerationService({
      provider: {
        name: 'gemini',
        model: 'mock-gemini',
        isConfigured: true,
        generateStructuredJson: vi.fn(),
      },
      quotaManager,
      logger: createLogger('silent'),
      maxRetries: 0,
    });

    const result = await svc.moderate('Great shot!');
    expect(tryConsumeAsync).toHaveBeenCalledTimes(1);
    expect(tryConsumeAsync).toHaveBeenCalledWith('moderation');
    expect(result.source).toBe('provider_unavailable');
    expect(result.decision.reasonCode).toBe('quota_exhausted');
  });
});

describe('Observability regression: disabled AI and quota rejections do not count as provider requests', () => {
  const makeStubRepo = (rows: CommentaryRow[]): CommentaryRepository => {
    const queue = [...rows];
    return {
      getPendingBacklogState: vi.fn(async () => ({
        pendingCount: queue.length,
        oldestPendingAgeMs: 0,
      })),
      claimPendingCommentary: vi.fn(async (_matchId, limit = 6) => queue.splice(0, limit)),
      saveCommentaryBySeq: vi.fn(async () => true),
      listPendingCommentary: vi.fn(async () => queue),
      listCommentary: vi.fn(async () => ({
        matchId: 'demo',
        cycleId: 'c1',
        items: [],
        nextBeforeSeq: null,
      })),
      getCommentaryCoverageStats: vi.fn(async () => ({
        total: rows.length,
        pending: queue.length,
        generated: 0,
        fallback: rows.length - queue.length,
        failed: 0,
        missing: 0,
        oldestPendingAgeMs: 0,
        aiCoveragePct: 0,
      })),
      getPlayerNames: vi.fn(async () => new Map()),
    };
  };

  it('counts 0 provider requests when AI provider is disabled', async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((seq) => makePendingRow(seq, Date.now()));
    const generateStructuredJson = vi.fn();
    const svc = createCommentaryService({
      provider: {
        name: 'gemini',
        model: 'mock',
        isConfigured: false,
        generateStructuredJson,
      },
      quotaManager: new AiQuotaManager(),
      logger: createLogger('silent'),
    });
    const worker = createCommentaryWorker({
      matchId: 'demo',
      repository: makeStubRepo(rows),
      service: svc,
      logger: createLogger('silent'),
      batchSize: 6,
    });

    await worker.drainOnce(true);
    const m = worker.getMetrics();
    expect(generateStructuredJson).not.toHaveBeenCalled();
    expect(m.batchesProcessed).toBe(1);
    expect(m.providerRequests).toBe(0);
    expect(m.providerAttempts).toBe(0);
    expect(m.providerSuccesses).toBe(0);
    expect(m.quotaRejections).toBe(0);
    expect(m.totalGenerated).toBe(0);
    expect(m.totalFallback).toBe(6);
    expect(m.aiCoveragePct).toBe(0);
  });

  it('counts 0 provider requests and 1 quota rejection when quota blocks a batch', async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((seq) => makePendingRow(seq, Date.now()));
    const generateStructuredJson = vi.fn();
    const quotaManager = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 1, maxPerDay: 1 },
        ask: { maxPerMinute: 1, maxPerDay: 1 },
        commentary: { maxPerMinute: 1, maxPerDay: 1 },
      },
      providerCap: { maxPerMinute: 1, maxPerDay: 1 },
    });
    quotaManager.tryConsume('commentary'); // Exhaust immediately.

    const svc = createCommentaryService({
      provider: {
        name: 'gemini',
        model: 'mock',
        isConfigured: true,
        generateStructuredJson,
      },
      quotaManager,
      logger: createLogger('silent'),
    });
    const worker = createCommentaryWorker({
      matchId: 'demo',
      repository: makeStubRepo(rows),
      service: svc,
      logger: createLogger('silent'),
      batchSize: 6,
    });

    await worker.drainOnce(true);
    const m = worker.getMetrics();
    expect(generateStructuredJson).not.toHaveBeenCalled();
    expect(m.batchesProcessed).toBe(1);
    expect(m.providerRequests).toBe(0);
    expect(m.providerAttempts).toBe(0);
    expect(m.providerSuccesses).toBe(0);
    expect(m.quotaRejections).toBe(1);
    expect(m.totalFallback).toBe(6);
  });

  it('counts 1 provider request and 0 successes when provider throws', async () => {
    const rows = [1, 2, 3].map((seq) => makePendingRow(seq, Date.now()));
    const generateStructuredJson = vi.fn(async () => {
      throw new Error('simulated timeout');
    });
    const svc = createCommentaryService({
      provider: {
        name: 'gemini',
        model: 'mock',
        isConfigured: true,
        generateStructuredJson,
      },
      quotaManager: new AiQuotaManager(),
      logger: createLogger('silent'),
    });
    const worker = createCommentaryWorker({
      matchId: 'demo',
      repository: makeStubRepo(rows),
      service: svc,
      logger: createLogger('silent'),
      batchSize: 6,
    });

    await worker.drainOnce(true);
    const m = worker.getMetrics();
    expect(generateStructuredJson).toHaveBeenCalledTimes(1);
    expect(m.batchesProcessed).toBe(1);
    expect(m.providerRequests).toBe(1);
    expect(m.providerAttempts).toBe(1);
    expect(m.providerSuccesses).toBe(0);
    expect(m.quotaRejections).toBe(0);
    expect(m.totalGenerated).toBe(0);
    expect(m.totalFallback).toBe(3);
  });
});
