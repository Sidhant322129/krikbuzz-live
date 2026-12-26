import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiServiceError } from '../services/ai/ai.errors.js';
import { AiCircuitBreaker, type AiProvider } from '../services/ai/ai.provider.js';
import { AiQuotaManager } from '../services/ai/ai.quota.js';
import { createRoutedAiProvider } from '../services/ai/ai.router.js';
import { createCloudflareNeuronBudget, utcDayKey } from '../services/ai/cloudflare.budget.js';
import {
  calculateCloudflareNeurons,
  createCloudflareProvider,
  resolveCloudflareRunUrl,
} from '../services/ai/cloudflare.client.js';
import {
  compactDeliveryPayload,
  createCommentaryService,
  type CommentaryContext,
} from '../services/ai/commentary.service.js';
import { createLogger } from '../utils/logger.js';

const FAKE_ACCOUNT_ID = '00001111222233334444555566667777';
const FAKE_API_TOKEN = 'cf-stub-token-never-real-999999';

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

describe('Cloudflare Workers AI client adapter (M6)', () => {
  let server: http.Server;
  let baseUrl = '';
  let nextMode:
    | 'ok_string'
    | 'ok_object_no_usage'
    | 'success_false'
    | '429'
    | '500'
    | 'bad_json'
    | 'empty'
    | 'redirect'
    | 'slow'
    | 'echo_secret_401' = 'ok_string';
  let lastAuthHeader: string | undefined;
  let lastPath: string | undefined;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      lastAuthHeader = req.headers.authorization;
      lastPath = req.url;

      if (nextMode === 'redirect') {
        res.writeHead(302, { Location: 'https://evil.example.com/steal' });
        res.end();
        return;
      }
      if (nextMode === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '4' });
        res.end(JSON.stringify({ success: false, errors: [{ code: 429 }] }));
        return;
      }
      if (nextMode === '500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false }));
        return;
      }
      if (nextMode === 'echo_secret_401') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            errors: [{ code: 10000, message: `bad ${FAKE_ACCOUNT_ID} ${FAKE_API_TOKEN}` }],
          }),
        );
        return;
      }
      if (nextMode === 'success_false') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            errors: [{ code: 7003, message: `nope ${FAKE_ACCOUNT_ID}` }],
          }),
        );
        return;
      }
      if (nextMode === 'bad_json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{not-valid-json');
        return;
      }
      if (nextMode === 'empty') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, result: { response: '   ' } }));
        return;
      }
      if (nextMode === 'slow') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: true,
                result: { response: JSON.stringify({ text: 'Dot ball from Ravi to Arun.' }) },
              }),
            );
          }
        }, 350);
        return;
      }
      if (nextMode === 'ok_object_no_usage') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            result: { response: { text: 'Dot ball, Ravi keeps Arun quiet.' } },
          }),
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          result: {
            response: JSON.stringify({ text: 'Dot ball, Ravi keeps Arun quiet.' }),
            usage: { prompt_tokens: 342, completion_tokens: 147, total_tokens: 489 },
          },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('validates HTTPS URL, model characters, account ID format, and embedded credentials', () => {
    const url = resolveCloudflareRunUrl({
      accountId: FAKE_ACCOUNT_ID,
      model: '@cf/ibm-granite/granite-4.0-h-micro',
    });
    expect(url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${FAKE_ACCOUNT_ID}/ai/run/@cf/ibm-granite/granite-4.0-h-micro`,
    );
    expect(() =>
      resolveCloudflareRunUrl({
        accountId: FAKE_ACCOUNT_ID,
        model: '@cf/ibm-granite/granite-4.0-h-micro',
        baseUrl: 'http://api.cloudflare.com',
      }),
    ).toThrow(/HTTPS/);
    expect(() =>
      resolveCloudflareRunUrl({
        accountId: 'bad account/id',
        model: '@cf/ibm-granite/granite-4.0-h-micro',
      }),
    ).toThrow(/account/i);
    expect(() =>
      resolveCloudflareRunUrl({
        accountId: FAKE_ACCOUNT_ID,
        model: '@cf/ibm/../evil',
      }),
    ).toThrow(/invalid/i);
    expect(() =>
      resolveCloudflareRunUrl({
        accountId: FAKE_ACCOUNT_ID,
        model: '@cf/ibm-granite/granite-4.0-h-micro',
        baseUrl: 'https://user:pass@api.cloudflare.com',
      }),
    ).toThrow(/credentials/);
  });

  it('stays disabled when enabled=false or credentials are missing', () => {
    expect(
      createCloudflareProvider({
        enabled: false,
        accountId: FAKE_ACCOUNT_ID,
        apiToken: FAKE_API_TOKEN,
        baseUrl,
        allowLoopbackHttp: true,
      }).isConfigured,
    ).toBe(false);
    expect(
      createCloudflareProvider({
        enabled: true,
        accountId: '',
        apiToken: FAKE_API_TOKEN,
        baseUrl,
        allowLoopbackHttp: true,
      }).isConfigured,
    ).toBe(false);
  });

  it('parses reported/estimated usage, rejects errors without leaking secrets, and enforces timeouts', async () => {
    const provider = createCloudflareProvider({
      enabled: true,
      accountId: FAKE_ACCOUNT_ID,
      apiToken: FAKE_API_TOKEN,
      model: '@cf/ibm-granite/granite-4.0-h-micro',
      baseUrl,
      allowLoopbackHttp: true,
    });

    nextMode = 'ok_string';
    const r1 = await provider.generateStructuredJson({
      systemInstruction: 'sys',
      prompt: 'prompt',
      timeoutMs: 2000,
    });
    expect(r1.model).toBe('cloudflare:@cf/ibm-granite/granite-4.0-h-micro');
    expect(lastAuthHeader).toBe(`Bearer ${FAKE_API_TOKEN}`);
    expect(lastPath).toBe(
      `/client/v4/accounts/${FAKE_ACCOUNT_ID}/ai/run/@cf/ibm-granite/granite-4.0-h-micro`,
    );
    expect(r1.usage?.usageSource).toBe('reported');
    expect(r1.usage?.estimatedNeurons).toBe(calculateCloudflareNeurons(342, 147));

    nextMode = 'ok_object_no_usage';
    const r2 = await provider.generateStructuredJson({
      systemInstruction: 'sys',
      prompt: 'prompt',
      timeoutMs: 2000,
    });
    expect(JSON.parse(r2.rawText)).toEqual({ text: 'Dot ball, Ravi keeps Arun quiet.' });
    expect(r2.usage?.usageSource).toBe('estimated');

    nextMode = 'success_false';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR', retryable: false });

    nextMode = 'echo_secret_401';
    try {
      await provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      });
      throw new Error('should have thrown');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toContain('HTTP 401');
      expect(msg).not.toContain(FAKE_ACCOUNT_ID);
      expect(msg).not.toContain(FAKE_API_TOKEN);
    }

    nextMode = '429';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_RATE_LIMITED', retryable: true, retryAfterMs: 4000 });

    nextMode = '500';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR', retryable: true });

    nextMode = 'bad_json';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_MALFORMED_RESPONSE', retryable: false });

    nextMode = 'empty';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_MALFORMED_RESPONSE', retryable: false });

    nextMode = 'redirect';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR' });

    nextMode = 'slow';
    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'sys',
        prompt: 'prompt',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT', retryable: true });

    const usage = provider.getUsageStats();
    expect(usage.usageReportedResponses).toBe(1);
    expect(usage.usageEstimatedResponses).toBe(1);
    const stats = provider.getInvocationStats();
    expect(stats.invocations).toBe(10);
    expect(stats.successes).toBe(2);
    expect(stats.failures).toBe(8);
  });
});

describe('Cloudflare neuron budget & 3-provider commentary failover chain', () => {
  it('enforces daily neuron safety ceiling, reconciles actual usage, and resets on UTC day rollover', async () => {
    const budget = await createCloudflareNeuronBudget({
      maxNeuronsPerDay: 5,
      logger: createLogger('silent'),
    });

    const day1 = Date.parse('2026-12-26T10:00:00Z');
    const r1 = await budget.reserve(3, day1);
    expect(r1.allowed).toBe(true);
    await budget.settle(r1.reserved, 2.02, r1.utcDay);
    expect(budget.getSnapshot(day1).usedToday).toBeCloseTo(2.02, 2);

    const r2 = await budget.reserve(3.5, day1);
    expect(r2.allowed).toBe(false);

    const day2 = Date.parse('2026-12-27T00:00:05Z');
    expect(utcDayKey(day2)).toBe('2026-12-27');
    const r3 = await budget.reserve(4, day2);
    expect(r3.allowed).toBe(true);
    expect(budget.getSnapshot(day2).usedToday).toBeCloseTo(4, 2);
    await budget.close();
  });

  it('routes Gemini -> Groq -> Cloudflare and applies tertiaryTimeoutMs only to Cloudflare', async () => {
    const gemini: AiProvider = {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => {
        throw new AiServiceError('AI_RATE_LIMITED', '429', true);
      }),
    };
    const groq: AiProvider = {
      name: 'groq',
      model: 'llama-stub',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => {
        throw new AiServiceError('AI_PROVIDER_ERROR', '503', true);
      }),
    };
    const cfSpy = vi.fn(async (req: { timeoutMs: number }) => {
      expect(req.timeoutMs).toBe(10_000);
      return {
        rawText: JSON.stringify({ text: 'Dot ball, Ravi keeps Arun quiet.' }),
        model: 'cloudflare:@cf/ibm-granite/granite-4.0-h-micro',
        latencyMs: 5500,
        usage: {
          promptTokens: 342,
          completionTokens: 147,
          totalTokens: 489,
          estimatedNeurons: 2.02059,
          usageSource: 'reported' as const,
        },
      };
    });
    const cloudflare = {
      name: 'cloudflare',
      model: '@cf/ibm-granite/granite-4.0-h-micro',
      isConfigured: true,
      generateStructuredJson: cfSpy,
      estimateRequestNeurons: () => 2.5,
      getUsageStats: () => ({
        promptTokens: 342,
        completionTokens: 147,
        totalTokens: 489,
        estimatedNeurons: 2.02059,
        usageReportedResponses: 1,
        usageEstimatedResponses: 0,
        inputNeuronsPer1M: 1542,
        outputNeuronsPer1M: 10_158,
      }),
    };

    const budget = await createCloudflareNeuronBudget({
      maxNeuronsPerDay: 8500,
      logger: createLogger('silent'),
    });
    const router = createRoutedAiProvider({
      primary: gemini,
      secondary: groq,
      tertiary: cloudflare,
      routingMode: 'failover',
      workload: 'commentary',
      tertiaryNeuronBudget: budget,
      tertiaryTimeoutMs: 10_000,
      logger: createLogger('silent'),
    });

    const svc = createCommentaryService({
      provider: router,
      quotaManager: new AiQuotaManager(),
      logger: createLogger('silent'),
      timeoutMs: 5000,
      maxRetries: 0,
      enforceServiceQuota: false,
    });

    const out = await svc.generateForDelivery(DOT_CTX);
    expect(out.source).toBe('ai');
    expect(out.modelName).toBe('cloudflare:@cf/ibm-granite/granite-4.0-h-micro');
    expect(gemini.generateStructuredJson).toHaveBeenCalledTimes(1);
    expect(groq.generateStructuredJson).toHaveBeenCalledTimes(1);
    expect(cfSpy).toHaveBeenCalledTimes(1);

    const t = router.getTelemetry();
    expect(t.chain).toEqual(['gemini', 'groq', 'cloudflare']);
    expect(t.failovers).toBe(2);
    expect(t.lastUsedProvider).toBe('cloudflare');
    expect(t.cloudflareNeurons?.usedToday).toBeCloseTo(2.021, 3);
    await budget.close();
  });

  it('falls back cleanly (never labeled ai) when all providers fail or Cloudflare neuron budget is exhausted', async () => {
    const geminiBreaker = new AiCircuitBreaker({ failureThreshold: 1, cooldownMs: 60_000 });
    geminiBreaker.recordFailure();

    const groqQuota = new AiQuotaManager({
      budgets: {
        moderation: { maxPerMinute: 1, maxPerDay: 1 },
        ask: { maxPerMinute: 1, maxPerDay: 1 },
        commentary: { maxPerMinute: 1, maxPerDay: 1 },
      },
      providerCap: { maxPerMinute: 1, maxPerDay: 1 },
    });
    groqQuota.tryConsume('commentary');

    const budget = await createCloudflareNeuronBudget({
      maxNeuronsPerDay: 2,
      logger: createLogger('silent'),
    });
    const init = await budget.reserve(2);
    expect(init.allowed).toBe(true);

    const cfMock = vi.fn();
    const router = createRoutedAiProvider({
      primary: {
        name: 'gemini',
        model: 'g',
        isConfigured: true,
        generateStructuredJson: vi.fn(),
      },
      secondary: {
        name: 'groq',
        model: 'q',
        isConfigured: true,
        generateStructuredJson: vi.fn(),
      },
      tertiary: {
        name: 'cloudflare',
        model: 'cf',
        isConfigured: true,
        generateStructuredJson: cfMock,
        estimateRequestNeurons: () => 1,
      },
      routingMode: 'failover',
      workload: 'commentary',
      primaryBreaker: geminiBreaker,
      secondaryQuotaManager: groqQuota,
      tertiaryNeuronBudget: budget,
      logger: createLogger('silent'),
    });

    const svc = createCommentaryService({
      provider: router,
      quotaManager: new AiQuotaManager(),
      logger: createLogger('silent'),
      enforceServiceQuota: false,
    });

    const out = await svc.generateForDelivery(DOT_CTX);
    expect(out.source).toBe('fallback');
    expect(out.status).toBe('fallback');
    expect(out.modelName).toBeNull();
    expect(out.errorCode).toBe('quota_exhausted');
    expect(cfMock).not.toHaveBeenCalled();
    expect(router.getTelemetry().secondaryQuotaExhaustions).toBe(1);
    expect(router.getTelemetry().tertiaryNeuronExhaustions).toBe(1);
    await budget.close();
  });

  it('compactDeliveryPayload omits default none/0/false fields while preserving wickets and extras', () => {
    const dot = compactDeliveryPayload(DOT_CTX, true);
    expect(dot).toEqual({
      seq: 1,
      ov: '0.1',
      batter: 'Arun',
      bowler: 'Ravi',
      runs: 0,
      tot: 0,
    });
    const wkt = compactDeliveryPayload(
      {
        ...DOT_CTX,
        extraType: 'no_ball',
        extraRuns: 1,
        totalRuns: 1,
        isWicket: true,
        wicketType: 'run_out',
        dismissedPlayerName: 'Kiran',
        freeHitDelivery: true,
      },
      false,
    );
    expect(wkt).toEqual({
      ov: '0.1',
      batter: 'Arun',
      bowler: 'Ravi',
      runs: 0,
      tot: 1,
      ext: 'no_ball',
      extR: 1,
      w: 'run_out',
      out: 'Kiran',
      fh: 1,
    });
  });

  it('redacts Cloudflare and Groq secret keys in structured logs', () => {
    const chunks: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      chunks.push(String(chunk));
      return true;
    });
    try {
      const logger = createLogger('info');
      logger.info('cfg', {
        cloudflare_api_token: FAKE_API_TOKEN,
        cloudflare_account_id: FAKE_ACCOUNT_ID,
        groq_api_key: 'gsk-stub',
        model: '@cf/ibm-granite/granite-4.0-h-micro',
      });
    } finally {
      spy.mockRestore();
    }
    const line = chunks.join('');
    expect(line).not.toContain(FAKE_API_TOKEN);
    expect(line).not.toContain(FAKE_ACCOUNT_ID);
    expect(line).not.toContain('gsk-stub');
    expect(line).toContain('[REDACTED]');
    expect(line).toContain('@cf/ibm-granite/granite-4.0-h-micro');
  });
});
