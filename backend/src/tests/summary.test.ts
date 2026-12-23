import { describe, expect, it, vi } from 'vitest';
import { inningsSummaryReadyWsMessageSchema } from '@krikbuzz/shared';
import type { AiProvider } from '../services/ai/ai.provider.js';
import { AiQuotaManager } from '../services/ai/ai.quota.js';
import {
  buildInningsHighlightCandidates,
  selectInningsHighlightsWithValidation,
} from '../services/ai/summary.service.js';

describe('G2 innings highlights & validation', () => {
  it('handles normal completion, all-out, early chase, and tiny 1-ball innings truthfully', () => {
    const allOut = buildInningsHighlightCandidates({
      inningsNumber: 1,
      totalRuns: 128,
      wickets: 10,
      legalBalls: 103,
      extrasTotal: 6,
      topScorerName: 'A. Sharma',
      topScorerRuns: 52,
      topBowlerName: 'J. Bumrah',
      topBowlerWickets: 4,
      fours: 12,
      sixes: 3,
    });
    expect(allOut[0]?.text).toContain('all out for 128');
    expect(allOut.some((c) => c.id === 'extras')).toBe(true);

    const chase = buildInningsHighlightCandidates({
      inningsNumber: 2,
      totalRuns: 129,
      wickets: 3,
      legalBalls: 92,
      targetRuns: 129,
      topScorerName: 'V. Kohli',
      topScorerRuns: 64,
      topBowlerName: 'M. Siraj',
      topBowlerWickets: 2,
      fours: 10,
      sixes: 4,
    });
    expect(chase[0]?.text).toContain('Chased target 129');

    const tiny = buildInningsHighlightCandidates({
      inningsNumber: 2,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 1,
      topScorerName: null,
      topScorerRuns: 0,
      topBowlerName: null,
      topBowlerWickets: 0,
      fours: 0,
      sixes: 0,
    });
    expect(tiny).toHaveLength(4);
    expect(tiny.some((c) => c.id === 'no_batter_runs')).toBe(true);
    expect(tiny.some((c) => c.id === 'no_wickets')).toBe(true);
  });

  it('accepts valid LLM selection of exactly 3 unique allowlisted candidate IDs', async () => {
    const mockProvider: AiProvider = {
      name: 'mock',
      model: 'gemini-test',
      isConfigured: true,
      generateStructuredJson: vi.fn().mockResolvedValue({
        rawText: JSON.stringify({ selectedIds: ['total', 'boundaries', 'top_bowler'] }),
        model: 'gemini-test',
        latencyMs: 12,
      }),
    };
    const quotaManager = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 7, maxPerDay: 220 },
        ask: { maxPerMinute: 5, maxPerDay: 160 },
        commentary: { maxPerMinute: 3, maxPerDay: 120 },
        summary: { maxPerMinute: 2, maxPerDay: 40 },
      },
    });

    const result = await selectInningsHighlightsWithValidation(
      {
        inningsNumber: 1,
        totalRuns: 164,
        wickets: 6,
        legalBalls: 120,
        topScorerName: 'R. Sharma',
        topScorerRuns: 68,
        topBowlerName: 'J. Yadav',
        topBowlerWickets: 3,
        fours: 14,
        sixes: 6,
      },
      { provider: mockProvider, quotaManager },
    );

    expect(result.source).toBe('ai');
    expect(result.modelName).toBe('gemini-test');
    expect(result.highlights).toHaveLength(3);
    expect(result.evidenceRefs).toEqual([
      'innings:1:total',
      'innings:1:boundaries',
      'innings:1:top_bowler',
    ]);
  });

  it('rejects malformed, duplicate, or hallucinated AI IDs and falls back honestly', async () => {
    const generateStructuredJson = vi
      .fn()
      .mockResolvedValueOnce({
        rawText: JSON.stringify({ selectedIds: ['total', 'total', 'hallucinated_id'] }),
        model: 'gemini-test',
        latencyMs: 10,
      })
      .mockResolvedValueOnce({
        rawText: 'NOT_JSON',
        model: 'gemini-test',
        latencyMs: 10,
      });

    const mockProvider: AiProvider = {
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
        summary: { maxPerMinute: 5, maxPerDay: 40 },
      },
    });

    const result = await selectInningsHighlightsWithValidation(
      {
        inningsNumber: 1,
        totalRuns: 150,
        wickets: 5,
        legalBalls: 120,
        topScorerName: 'A. Batter',
        topScorerRuns: 55,
        topBowlerName: 'B. Bowler',
        topBowlerWickets: 2,
        fours: 11,
        sixes: 5,
      },
      { provider: mockProvider, quotaManager },
    );

    expect(generateStructuredJson).toHaveBeenCalledTimes(2);
    expect(result.source).toBe('fallback');
    expect(result.modelName).toBeNull();
    expect(result.highlights).toHaveLength(3);
  });

  it('validates non-ball innings_summary_ready WS event schema', () => {
    const parsed = inningsSummaryReadyWsMessageSchema.safeParse({
      type: 'innings_summary_ready',
      matchId: 'demo',
      cycleId: 'cycle-1',
      inningsId: 'inn-1',
      inningsNumber: 1,
      source: 'fallback',
    });
    expect(parsed.success).toBe(true);
  });
});
