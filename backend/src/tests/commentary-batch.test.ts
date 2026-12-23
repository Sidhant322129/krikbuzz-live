import { describe, expect, it, vi } from 'vitest';
import type { AiProvider } from '../services/ai/ai.provider.js';
import { AiQuotaManager } from '../services/ai/ai.quota.js';
import {
  createCommentaryService,
  type CommentaryContext,
} from '../services/ai/commentary.service.js';
import { createLogger } from '../utils/logger.js';

function makeBall(seq: number, overrides: Partial<CommentaryContext> = {}): CommentaryContext {
  return {
    matchId: 'demo',
    cycleId: 'c1',
    seq,
    inningsNumber: 1,
    overNumber: 2,
    legalBallCount: seq % 6 || 6,
    batterName: 'A. Sharma',
    bowlerName: 'J. Bumrah',
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'none',
    totalRuns: 0,
    isWicket: false,
    wicketType: null,
    boundaryType: 'none',
    freeHitDelivery: false,
    ...overrides,
  };
}

describe('Quota-aware batched commentary generation', () => {
  it('consumes 1 quota slot for an entire batch and isolates per-ball validation failures', async () => {
    const generateStructuredJson = vi.fn().mockResolvedValue({
      rawText: JSON.stringify({
        items: [
          // Valid AI line for seq 101
          { seq: 101, text: 'A. Sharma punches a crisp four off J. Bumrah.' },
          // Hallucinated speed for seq 102 -> ONLY seq 102 must fall back!
          { seq: 102, text: 'A 148 km/h thunderbolt beats the bat.' },
          // seq 103 intentionally omitted by model -> must fall back with missing_batch_item!
          // Non-striker run-out valid line for seq 104
          { seq: 104, text: 'WICKET! R. Verma is run out before reaching the crease.' },
        ],
      }),
      model: 'gemini-test',
      latencyMs: 25,
    });

    const provider: AiProvider = {
      name: 'mock',
      model: 'gemini-test',
      isConfigured: true,
      generateStructuredJson,
    };

    const quotaManager = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 7, maxPerDay: 220 },
        ask: { maxPerMinute: 5, maxPerDay: 160 },
        commentary: { maxPerMinute: 3, maxPerDay: 120 },
        summary: { maxPerMinute: 2, maxPerDay: 40 },
      },
    });

    const service = createCommentaryService({
      provider,
      quotaManager,
      logger: createLogger('silent'),
    });

    const batch: CommentaryContext[] = [
      makeBall(101, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
      makeBall(102, { batterRuns: 0, totalRuns: 0 }),
      makeBall(103, { batterRuns: 1, totalRuns: 1 }),
      makeBall(104, {
        isWicket: true,
        wicketType: 'run_out',
        dismissedPlayerName: 'R. Verma',
      }),
    ];

    const res = await service.generateForBatch(batch);

    // Exactly ONE provider call & ONE quota hit for all 4 deliveries!
    expect(generateStructuredJson).toHaveBeenCalledTimes(1);
    expect(quotaManager.getStats('commentary').minuteUsed).toBe(1);

    expect(res.get(101)).toMatchObject({ source: 'ai', status: 'generated' });
    expect(res.get(102)).toMatchObject({
      source: 'fallback',
      status: 'fallback',
      errorCode: 'hallucinated_fact',
    });
    expect(res.get(103)).toMatchObject({
      source: 'fallback',
      status: 'fallback',
      errorCode: 'missing_batch_item',
    });
    expect(res.get(104)).toMatchObject({ source: 'ai', status: 'generated' });
  });
});
