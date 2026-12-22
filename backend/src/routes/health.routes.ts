import { Router } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';
import { checkDatabaseReady, type PgPool } from '../db/pool.js';

export function createHealthRouter(dbPool: PgPool | null = null): Router {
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

  return router;
}
