import { Router } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';
import { checkDatabaseReady, type PgPool } from '../db/pool.js';
import type { SimulatorStatusSnapshot } from '../services/simulator.service.js';

export interface OperationalStatusProvider {
  getSimulatorStatus?: () => SimulatorStatusSnapshot | null;
  getRedisConnected?: () => boolean;
  getAiStatus?: () => Record<string, unknown> | null;
}

export function createHealthRouter(
  dbPool: PgPool | null = null,
  diagnostics?: OperationalStatusProvider,
): Router {
  const router = Router();

  /**
   * Mandatory liveness endpoint.
   * MUST return exact JSON shape: { "status": "ok" }
   */
  router.get('/health', (_req, res) => {
    const payload: HealthResponse = { status: 'ok' };
    res.status(200).json(payload);
  });

  /**
   * Lightweight server clock endpoint used strictly by latency benchmark probes
   * to estimate Cristian clock-offset bounds without changing /api/health.
   */
  router.get('/time', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ serverTimeMs: Date.now() });
  });

  /**
   * Database readiness endpoint.
   * Returns 200 when PostgreSQL responds safely, or 503 without exposing internals.
   */
  router.get('/health/ready', async (_req, res) => {
    const ready = await checkDatabaseReady(dbPool);
    if (ready) {
      res.status(200).json({ status: 'ready' });
      return;
    }
    res.status(503).json({ status: 'unavailable' });
  });

  /**
   * Bounded public-safe operational freshness endpoint (zero secrets, DB URLs, or PII).
   * Keeps /api/health strictly {"status":"ok"} and /api/health/ready strictly {"status":"ready"}.
   */
  router.get('/health/status', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const dbReady = await checkDatabaseReady(dbPool);
    const simulator = diagnostics?.getSimulatorStatus?.() ?? null;
    const redisConnected = diagnostics?.getRedisConnected?.() ?? false;
    const ai = diagnostics?.getAiStatus?.() ?? null;
    const overallStatus = !dbReady
      ? 'unavailable'
      : simulator && simulator.enabled && simulator.stalled
        ? 'degraded'
        : 'ok';
    res.status(dbReady ? 200 : 503).json({
      status: overallStatus,
      checkedAt: new Date().toISOString(),
      dbReady,
      redisConnected,
      ...(simulator ? { simulator } : {}),
      ...(ai ? { ai } : {}),
    });
  });

  return router;
}
