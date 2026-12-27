import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { apiErrorResponseSchema, healthResponseSchema } from '@krikbuzz/shared';
import { createApp } from '../app.js';
import { createLogger } from '../utils/logger.js';

const silentLogger = createLogger('silent');

describe('Backend foundation API', () => {
  const app = createApp({ nodeEnv: 'test', logger: silentLogger });

  it('GET /api/health returns HTTP 200 with exact { status: "ok" } JSON', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/i);
    expect(res.body).toEqual({ status: 'ok' });
    expect(Object.keys(res.body)).toEqual(['status']);
    expect(healthResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it('unknown /api endpoint returns consistent JSON 404 with requestId', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/i);
    expect(apiErrorResponseSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.requestId).toBeDefined();
  });

  it('invalid JSON payload returns HTTP 400 consistent JSON error', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{ invalid json');

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/i);
    expect(apiErrorResponseSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.error).toBe('Invalid JSON payload');
  });

  it('oversized JSON payload returns HTTP 413 JSON error', async () => {
    const oversized = JSON.stringify({ data: 'a'.repeat(120_000) });
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send(oversized);

    expect(res.status).toBe(413);
    expect(res.headers['content-type']).toMatch(/application\/json/i);
    expect(apiErrorResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it('includes Helmet security headers and hides x-powered-by', async () => {
    const res = await request(app).get('/api/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('generates X-Request-Id header and echoes safe incoming request IDs', async () => {
    const generated = await request(app).get('/api/health');
    expect(generated.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const echoed = await request(app).get('/api/health').set('X-Request-Id', 'trace-123.abc');
    expect(echoed.headers['x-request-id']).toBe('trace-123.abc');
  });

  it('hides internal error messages and stack traces in production mode', async () => {
    const prodApp = createApp({
      nodeEnv: 'production',
      logger: silentLogger,
      registerTestRoutes: (instance) => {
        instance.get('/api/boom', () => {
          throw new Error('Sensitive DB detail should never leak');
        });
      },
    });

    const res = await request(prodApp).get('/api/boom');

    expect(res.status).toBe(500);
    expect(apiErrorResponseSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.error).toBe('Internal server error');
    expect(res.body.stack).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('Sensitive DB detail');
  });

  it('GET /api/health/status returns bounded operational freshness without secrets', async () => {
    const statusApp = createApp({
      nodeEnv: 'test',
      logger: silentLogger,
      dbPool: {
        query: async () => ({ rows: [{ '?column?': 1 }] }),
      } as never,
      operationalStatus: {
        getRedisConnected: () => false,
        getSimulatorStatus: () => ({
          enabled: true,
          running: true,
          tickInFlight: false,
          intervalMs: 2500,
          stallThresholdMs: 15_000,
          stalled: true,
          lastAttemptAt: '2026-12-26T10:00:00.000Z',
          lastSuccessAt: '2026-12-26T09:59:00.000Z',
          lastCommittedSeq: 42,
          lastBallAgeMs: 60_000,
          lastGapMs: 2510,
          maxObservedGapMs: 3200,
          maxActiveGapMs: 3200,
          gapsOverThreshold: 1,
          activeGapsOverThreshold: 1,
          downtimeGaps: 0,
          gapThresholdMs: 3000,
          totalTicks: 10,
          totalCommitted: 9,
          notDueRetries: 1,
          lastLeaseWaitMs: 12,
          maxLeaseWaitMs: 45,
          lastDbMs: 85,
          p50DbMs: 80,
          p95DbMs: 190,
          p99DbMs: 210,
          maxDbMs: 210,
          lastTickDurationMs: 97,
          p50TickDurationMs: 92,
          p95TickDurationMs: 210,
          p99TickDurationMs: 240,
          maxTickDurationMs: 240,
          lastWakeLagMs: 4,
          p50SchedulingDelayMs: 4,
          p95SchedulingDelayMs: 12,
          p99SchedulingDelayMs: 18,
          maxSchedulingDelayMs: 18,
          maxWakeLagMs: 18,
          consecutiveFailures: 0,
          lastErrorCode: null,
          inFlightDurationMs: null,
        }),
        getAiStatus: () => ({
          aiEnabled: true,
          routingMode: 'failover',
          secondaryEnabled: false,
          cloudflareEnabled: true,
          cloudflareConfigured: true,
          cloudflareModel: '@cf/ibm-granite/granite-4.0-h-micro',
          actualAiCoveragePct: 73.02,
          cloudflare: {
            enabled: true,
            configured: true,
            model: '@cf/ibm-granite/granite-4.0-h-micro',
            requests: 12,
            successes: 11,
            failures: 1,
            estimatedNeuronsToday: 22.23,
            maxNeuronsPerDay: 8500,
          },
        }),
      },
    });

    const res = await request(statusApp).get('/api/health/status');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dbReady).toBe(true);
    expect(res.body.simulator.lastCommittedSeq).toBe(42);
    expect(res.body.simulator.stalled).toBe(true);
    expect(res.body.ai.cloudflare.configured).toBe(true);
    expect(res.body.ai.cloudflare.estimatedNeuronsToday).toBe(22.23);
    expect(res.body.ai.actualAiCoveragePct).toBe(73.02);
    expect(JSON.stringify(res.body)).not.toMatch(
      /secret|api_key|api_token|account_id|database_url|password/i,
    );
  });
});
