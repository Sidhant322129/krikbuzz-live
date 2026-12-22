import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { createPredictionRequestSchema } from '@krikbuzz/shared';
import { authorize } from '../middleware/authorize.js';
import type { MatchRepository } from '../repositories/match.repository.js';
import {
  PredictionDomainError,
  type PredictionRepository,
} from '../repositories/prediction.repository.js';

const sinceQuerySchema = z.coerce.number().int().min(0).default(0);

export interface SimulateHandler {
  (matchId: string): Promise<unknown>;
}

export function createMatchRouter(
  matchRepository: MatchRepository | null,
  authenticate: RequestHandler,
  onSimulate?: SimulateHandler,
  predictionRepository?: PredictionRepository | null,
): Router {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    if (!matchRepository) {
      res.status(503).json({ error: 'Match service is temporarily unavailable' });
      return;
    }
    try {
      const matches = await matchRepository.listMatches();
      res.status(200).json({ matches });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/scorecard', async (req, res, next) => {
    if (!matchRepository) {
      res.status(503).json({ error: 'Match service is temporarily unavailable' });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    try {
      const match = await matchRepository.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
        return;
      }

      const recentBalls = await matchRepository.getBallsSince(
        matchId,
        Math.max(0, match.lastSeq - 12),
        12,
      );
      const maxLegalBalls = match.oversPerInnings * 6;
      const remainingLegalBalls = Math.max(0, maxLegalBalls - match.legalBalls);

      res.status(200).json({
        matchId: match.id,
        title: match.title,
        status: match.status,
        cycleId: match.currentCycleId,
        cycleNumber: match.cycleNumber,
        inningsNumber: match.inningsNumber,
        totalRuns: match.totalRuns,
        wickets: match.wickets,
        legalBalls: match.legalBalls,
        overs: match.overs,
        runRate: match.runRate,
        remainingLegalBalls,
        lastSeq: match.lastSeq,
        recentBalls,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    if (!matchRepository) {
      res.status(503).json({ error: 'Match service is temporarily unavailable' });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const parsedSince = sinceQuerySchema.safeParse(req.query.since ?? 0);
    if (!parsedSince.success) {
      res.status(400).json({
        error: 'Query parameter "since" must be a non-negative integer',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const balls = await matchRepository.getBallsSince(matchId, parsedSince.data);
      res.status(200).json({ balls });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/predictions', authenticate, async (req, res, next) => {
    if (!predictionRepository) {
      res.status(503).json({
        error: 'Prediction service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required', requestId: req.requestId });
      return;
    }

    const parsed = createPredictionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid prediction payload',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        requestId: req.requestId,
      });
      return;
    }

    try {
      const prediction = await predictionRepository.createPrediction(userId, matchId, parsed.data);
      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof PredictionDomainError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          requestId: req.requestId,
        });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/predictions/me', authenticate, async (req, res, next) => {
    if (!predictionRepository) {
      res.status(503).json({
        error: 'Prediction service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required', requestId: req.requestId });
      return;
    }

    try {
      const payload = await predictionRepository.getMyPredictions(userId, matchId);
      res.status(200).json(payload);
    } catch (err) {
      if (err instanceof PredictionDomainError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          requestId: req.requestId,
        });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/leaderboard', async (req, res, next) => {
    if (!predictionRepository) {
      res.status(503).json({
        error: 'Leaderboard service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    try {
      const payload = await predictionRepository.getLeaderboard(matchId);
      res.status(200).json(payload);
    } catch (err) {
      if (err instanceof PredictionDomainError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          requestId: req.requestId,
        });
        return;
      }
      next(err);
    }
  });

  router.post('/:id/simulate', authenticate, authorize('admin'), async (req, res, next) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    if (!onSimulate) {
      res.status(503).json({
        error: 'Simulator is not enabled on this instance',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const result = await onSimulate(matchId);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
