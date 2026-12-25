import { describe, expect, it, vi } from 'vitest';
import type { CommentaryRepository, CommentaryRow } from '../repositories/commentary.repository.js';
import type { CommentaryService } from '../services/ai/commentary.service.js';
import { createCommentaryWorker } from '../services/ai/commentary-worker.js';
import { AiQuotaManager } from '../services/ai/ai.quota.js';
import { createLogger } from '../utils/logger.js';

function makeRow(seq: number, cycleId = 'c1', dismissedName: string | null = null): CommentaryRow {
  return {
    seq: String(seq),
    match_id: 'demo',
    match_cycle_id: cycleId,
    innings_number: 1,
    over_number: Math.floor((seq - 1) / 6),
    legal_ball_count: ((seq - 1) % 6) + 1,
    batter_runs: 1,
    extra_runs: 0,
    extra_type: 'none',
    total_runs: 1,
    is_wicket: Boolean(dismissedName),
    wicket_type: dismissedName ? 'run_out' : null,
    dismissed_player_name: dismissedName,
    boundary_type: 'none',
    free_hit_delivery: false,
    bowled_at: new Date(),
    striker_name: 'Virat Kohli',
    bowler_name: 'Mitchell Starc',
    commentary_text: null,
    status: 'pending',
    source: 'none',
    model_name: null,
    error_code: null,
  };
}

describe('CommentaryWorker & provider-wide quota cap (M6)', () => {
  it('partitions claimed rows strictly by (matchId, cycleId) and passes lease token + dismissedPlayerName', async () => {
    const claimed = [makeRow(10, 'c1'), makeRow(11, 'c1', 'Rohit Sharma'), makeRow(12, 'c2')];
    const repo: CommentaryRepository = {
      claimPendingCommentary: vi.fn(async () => claimed),
      saveCommentaryBySeq: vi.fn(async () => true),
      listPendingCommentary: vi.fn(async () => []),
      listCommentary: vi.fn(async () => ({
        matchId: 'demo',
        cycleId: 'c2',
        items: [],
        nextBeforeSeq: null,
      })),
      getCommentaryCoverageStats: vi.fn(async () => ({
        total: 3,
        pending: 0,
        generated: 3,
        fallback: 0,
        failed: 0,
        missing: 0,
        oldestPendingAgeMs: 0,
        aiCoveragePct: 100,
      })),
      getPlayerNames: vi.fn(async () => new Map()),
    };

    const generateForBatch = vi.fn(async (ctxs) => {
      const m = new Map();
      for (const c of ctxs) {
        m.set(c.seq, {
          text: `Commentary for #${c.seq}`,
          source: 'ai' as const,
          status: 'generated' as const,
          modelName: 'mock',
          errorCode: null,
        });
      }
      return m;
    });
    const generateForDelivery = vi.fn(async (ctx) => ({
      text: `Single for #${ctx.seq}`,
      source: 'ai' as const,
      status: 'generated' as const,
      modelName: 'mock',
      errorCode: null,
    }));

    const svc: CommentaryService = { generateForBatch, generateForDelivery };
    const ready: number[] = [];
    const worker = createCommentaryWorker({
      matchId: 'demo',
      repository: repo,
      service: svc,
      logger: createLogger('silent'),
      batchSize: 6,
      onCommentaryReady: (ev) => ready.push(ev.seq),
    });

    const savedCount = await worker.drainOnce(true);
    expect(savedCount).toBe(3);
    expect(generateForBatch).toHaveBeenCalledTimes(1); // cycle c1 (2 rows)
    expect(generateForDelivery).toHaveBeenCalledTimes(1); // cycle c2 (1 row)
    expect(ready).toEqual([10, 11, 12]);

    // Verify dismissedPlayerName passed for recovered non-striker run-out
    const batchArg = generateForBatch.mock.calls[0]![0];
    expect(batchArg[1].dismissedPlayerName).toBe('Rohit Sharma');

    // Verify expectedClaimToken forwarded to saveCommentaryBySeq
    for (const call of (repo.saveCommentaryBySeq as ReturnType<typeof vi.fn>).mock.calls) {
      expect(typeof call[0].expectedClaimToken).toBe('string');
      expect(call[0].expectedClaimToken.length).toBeGreaterThan(0);
    }
  });

  it('enforces provider-wide RPM/RPD ceiling across workloads', () => {
    const quota = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 5, maxPerDay: 10 },
        ask: { maxPerMinute: 5, maxPerDay: 10 },
        commentary: { maxPerMinute: 5, maxPerDay: 10 },
        summary: { maxPerMinute: 5, maxPerDay: 10 },
      },
      providerCap: { maxPerMinute: 3, maxPerDay: 3 },
    });

    expect(quota.tryConsume('moderation', 1000)).toBe(true);
    expect(quota.tryConsume('ask', 1001)).toBe(true);
    expect(quota.tryConsume('commentary', 1002)).toBe(true);
    // Provider-wide cap (3) hit even though individual workload caps allow 5!
    expect(quota.tryConsume('summary', 1003)).toBe(false);
    expect(quota.getGlobalStats(1003).minuteUsed).toBe(3);
    expect(quota.getGlobalStats(1003).dayUsed).toBe(3);
  });
});
