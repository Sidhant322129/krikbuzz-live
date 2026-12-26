import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CommentaryRepository, CommentaryRow } from '../repositories/commentary.repository.js';
import { AiServiceError } from '../services/ai/ai.errors.js';
import type { AiProvider } from '../services/ai/ai.provider.js';
import { AiQuotaManager } from '../services/ai/ai.quota.js';
import { createRoutedAiProvider } from '../services/ai/ai.router.js';
import {
  createCommentaryService,
  type CommentaryContext,
} from '../services/ai/commentary.service.js';
import { createCommentaryWorker } from '../services/ai/commentary-worker.js';
import {
  createOpenAiCompatibleProvider,
  resolveCompatibleChatCompletionsUrl,
} from '../services/ai/openai-compatible.client.js';
import { createLogger } from '../utils/logger.js';

const DOT_CTX: CommentaryContext = {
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

function makeRow(seq: number): CommentaryRow {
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
    bowled_at: new Date(),
    striker_name: 'Arun',
    bowler_name: 'Ravi',
    commentary_text: null,
    status: 'pending',
    source: 'none',
    model_name: null,
    error_code: null,
  };
}

describe('Secondary OpenAI-compatible commentary adapter (M6)', () => {
  let server: http.Server;
  let baseUrl = '';
  let nextBehavior: 'ok' | '429' | '500' | 'empty' | 'slow' | 'redirect' = 'ok';
  let lastAuthHeader: string | undefined;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      lastAuthHeader = req.headers.authorization;
      if (nextBehavior === 'redirect') {
        res.writeHead(302, { Location: 'https://evil.example.com/steal' });
        res.end();
        return;
      }
      if (nextBehavior === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '3' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      if (nextBehavior === '500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'upstream_failure' }));
        return;
      }
      if (nextBehavior === 'empty') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '   ' } }] }));
        return;
      }
      if (nextBehavior === 'slow') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({ text: 'Dot ball from Ravi to Arun.' }),
                    },
                  },
                ],
              }),
            );
          }
        }, 400);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'stub-v1',
          choices: [
            {
              message: {
                content: JSON.stringify({ text: 'Dot ball from Ravi to Arun.' }),
              },
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}/v1`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces HTTPS URLs and rejects embedded credentials', () => {
    expect(resolveCompatibleChatCompletionsUrl('https://api.example.com/openai/v1')).toBe(
      'https://api.example.com/openai/v1/chat/completions',
    );
    expect(
      resolveCompatibleChatCompletionsUrl('https://api.example.com/v1/chat/completions/'),
    ).toBe('https://api.example.com/v1/chat/completions');
    expect(() => resolveCompatibleChatCompletionsUrl('http://api.example.com/v1')).toThrow(/HTTPS/);
    expect(() =>
      resolveCompatibleChatCompletionsUrl('https://user:pass@api.example.com/v1'),
    ).toThrow(/credentials/);
  });

  it('stays disabled by default when enabled=false or credentials missing', () => {
    const disabled = createOpenAiCompatibleProvider({
      enabled: false,
      baseUrl,
      apiKey: 'stub-key',
      model: 'stub-v1',
      allowLoopbackHttp: true,
    });
    expect(disabled.isConfigured).toBe(false);
  });

  it('handles 200 JSON, 429 Retry-After, 500, empty response, redirect block, and timeout', async () => {
    const provider = createOpenAiCompatibleProvider({
      name: 'stub_secondary',
      enabled: true,
      baseUrl,
      apiKey: 'local-stub-token',
      model: 'stub-v1',
      allowLoopbackHttp: true,
    });

    nextBehavior = 'ok';
    const ok = await provider.generateStructuredJson({
      systemInstruction: 'sys',
      prompt: 'prompt',
      timeoutMs: 2000,
    });
    expect(ok.model).toBe('stub_secondary:stub-v1');
    expect(lastAuthHeader).toBe('Bearer local-stub-token');

    nextBehavior = '429';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_RATE_LIMITED', retryable: true, retryAfterMs: 3000 });

    nextBehavior = '500';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR', retryable: true });

    nextBehavior = 'empty';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_MALFORMED_RESPONSE', retryable: false });

    nextBehavior = 'redirect';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR' });

    nextBehavior = 'slow';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT', retryable: true });

    const stats = provider.getInvocationStats?.();
    expect(stats?.invocations).toBe(6);
    expect(stats?.successes).toBe(1);
    expect(stats?.failures).toBe(5);
  });
});

describe('RoutedAiProvider failover, quotas & adaptive batching (M6)', () => {
  it('fails over from primary quota exhaustion or 429 to secondary with accurate telemetry', async () => {
    const primary: AiProvider = {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => {
        throw new AiServiceError('AI_RATE_LIMITED', '429', true, 1000);
      }),
    };
    const secondary: AiProvider = {
      name: 'stub_secondary',
      model: 'stub-v1',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => ({
        rawText: JSON.stringify({ text: 'Dot ball from Ravi to Arun.' }),
        model: 'stub_secondary:stub-v1',
        latencyMs: 15,
      })),
    };
    const primaryQuota = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 5, maxPerDay: 5 },
        ask: { maxPerMinute: 5, maxPerDay: 5 },
        commentary: { maxPerMinute: 1, maxPerDay: 1 },
      },
      providerCap: { maxPerMinute: 5, maxPerDay: 5 },
    });
    const secondaryQuota = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 5, maxPerDay: 5 },
        ask: { maxPerMinute: 5, maxPerDay: 5 },
        commentary: { maxPerMinute: 5, maxPerDay: 5 },
      },
      providerCap: { maxPerMinute: 5, maxPerDay: 5 },
    });

    const router = createRoutedAiProvider({
      primary,
      secondary,
      routingMode: 'failover',
      workload: 'commentary',
      primaryQuotaManager: primaryQuota,
      secondaryQuotaManager: secondaryQuota,
      logger: createLogger('silent'),
    });

    // First call hits primary 429 -> fails over to secondary
    const r1 = await router.generateStructuredJson({
      systemInstruction: 'sys',
      prompt: 'p',
      timeoutMs: 1000,
    });
    expect(r1.model).toBe('stub_secondary:stub-v1');

    // Second call skips primary immediately due to exhausted primary quota -> fails over to secondary
    const r2 = await router.generateStructuredJson({
      systemInstruction: 'sys',
      prompt: 'p',
      timeoutMs: 1000,
    });
    expect(r2.model).toBe('stub_secondary:stub-v1');

    expect(primary.generateStructuredJson).toHaveBeenCalledTimes(1);
    expect(secondary.generateStructuredJson).toHaveBeenCalledTimes(2);
    const t = router.getTelemetry();
    expect(t.failovers).toBe(2);
    expect(t.primaryQuotaExhaustions).toBe(1);
    expect(t.secondaryQuotaExhaustions).toBe(0);
  });

  it('retries transient commentary provider failure with bounded backoff and counts real attempts', async () => {
    let calls = 0;
    const flakyProvider: AiProvider = {
      name: 'gemini',
      model: 'mock',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new AiServiceError('AI_PROVIDER_ERROR', '503', true, 1);
        return {
          rawText: JSON.stringify({ text: 'Dot ball, Ravi keeps Arun quiet.' }),
          model: 'mock',
          latencyMs: 12,
        };
      }),
    };
    const svc = createCommentaryService({
      provider: flakyProvider,
      quotaManager: new AiQuotaManager(),
      logger: createLogger('silent'),
      maxRetries: 1,
    });

    const out = await svc.generateForDelivery(DOT_CTX);
    expect(out.source).toBe('ai');
    expect(out.providerAttempts).toBe(2);
    expect(calls).toBe(2);
  });

  it('scales commentary batch size up to maxBatchSize during backlog recovery', async () => {
    const queue = Array.from({ length: 14 }, (_, i) => makeRow(i + 1));
    const repo: CommentaryRepository = {
      getPendingBacklogState: vi.fn(async () => ({
        pendingCount: queue.length,
        oldestPendingAgeMs: 20_000,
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
        total: 14,
        pending: queue.length,
        generated: 14 - queue.length,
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
          providerLatencyMs: 20,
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
      maxBatchSize: 12,
    });

    const saved = await worker.drainOnce(false);
    expect(saved).toBe(12);
    expect(worker.getMetrics().batchSizes).toEqual([12]);
    expect(worker.getMetrics().adaptiveScaleUps).toBe(1);
    expect(queue).toHaveLength(2);
  });
});
