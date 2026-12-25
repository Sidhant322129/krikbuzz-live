import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  askRequestSchema,
  createPredictionRequestSchema,
  postChatRequestSchema,
  type ChatWsMessage,
} from '@krikbuzz/shared';
import { authorize } from '../middleware/authorize.js';
import type { SlidingWindowRateLimiter } from '../middleware/chat-rate-limit.js';
import type { ChatRepository } from '../repositories/chat.repository.js';
import type { CommentaryRepository } from '../repositories/commentary.repository.js';
import type { MatchRepository } from '../repositories/match.repository.js';
import type { ScorecardRepository } from '../repositories/scorecard.repository.js';
import {
  SnapshotDomainError,
  type SnapshotRepository,
} from '../repositories/snapshot.repository.js';
import {
  PredictionDomainError,
  type PredictionRepository,
} from '../repositories/prediction.repository.js';
import type { AskService } from '../services/ai/ask.service.js';
import type { ModerationService } from '../services/ai/moderation.service.js';
import type { SummaryService } from '../services/ai/summary.service.js';

const sinceQuerySchema = z.coerce.number().int().min(0).default(0);
const throughQuerySchema = z.coerce.number().int().min(0);
const chatLimitSchema = z.coerce.number().int().min(1).max(100).default(30);
const commentaryLimitSchema = z.coerce.number().int().min(1).max(50).default(20);
const beforeSeqSchema = z.coerce.number().int().positive();

export interface SimulateHandler {
  (matchId: string): Promise<unknown>;
}

export interface ChatRouteDeps {
  chatRepository: ChatRepository | null;
  moderationService: ModerationService | null;
  rateLimiter: SlidingWindowRateLimiter;
  onChatBroadcast?: (message: ChatWsMessage) => void;
}

export interface IntelligenceRouteDeps {
  commentaryRepository: CommentaryRepository | null;
  askService: AskService | null;
  summaryService?: SummaryService | null;
}

export function createMatchRouter(
  matchRepository: MatchRepository | null,
  authenticate: RequestHandler,
  onSimulate?: SimulateHandler,
  predictionRepository?: PredictionRepository | null,
  chatDeps?: ChatRouteDeps | null,
  intelligenceDeps?: IntelligenceRouteDeps | null,
  scorecardRepository?: ScorecardRepository | null,
  optionalAuthenticate?: RequestHandler,
  snapshotRepository?: SnapshotRepository | null,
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
      // Single REPEATABLE READ READ ONLY snapshot so header score, innings aggregates,
      // batting/bowling tables, recent deliveries, turning points and lastSeq agree exactly.
      if (scorecardRepository?.getConsistentScorecard) {
        const consistent = await scorecardRepository.getConsistentScorecard(matchId);
        if (!consistent) {
          res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
          return;
        }
        res.status(200).json(consistent);
        return;
      }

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

      if (scorecardRepository) {
        const fullScorecard = await scorecardRepository.getFullScorecard(match, recentBalls);
        res.status(200).json(fullScorecard);
        return;
      }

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

  router.get('/:id/snapshot', async (req, res, next) => {
    if (!snapshotRepository) {
      res.status(503).json({
        error: 'Historical snapshot service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const parsedSeq = beforeSeqSchema.safeParse(req.query.seq);
    if (!parsedSeq.success || !Number.isSafeInteger(parsedSeq.data)) {
      res.status(400).json({
        error: 'Query parameter "seq" must be a positive safe integer',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const snapshot = await snapshotRepository.getSnapshotAtSeq(matchId, parsedSeq.data);
      res.status(200).json(snapshot);
    } catch (err) {
      if (err instanceof SnapshotDomainError) {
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

  router.get('/:id/chat', async (req, res, next) => {
    const chatRepository = chatDeps?.chatRepository ?? null;
    if (!chatRepository || !matchRepository) {
      res.status(503).json({
        error: 'Chat service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const parsedLimit = chatLimitSchema.safeParse(req.query.limit ?? 30);
    if (!parsedLimit.success) {
      res.status(400).json({
        error: 'Query parameter "limit" must be an integer between 1 and 100',
        requestId: req.requestId,
      });
      return;
    }

    const cursor =
      typeof req.query.cursor === 'string' && req.query.cursor.trim()
        ? req.query.cursor.trim()
        : undefined;

    try {
      const match = await matchRepository.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
        return;
      }

      const payload = await chatRepository.listApprovedMessages({
        matchId,
        limit: parsedLimit.data,
        cursor,
      });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/chat', authenticate, async (req, res, next) => {
    const chatRepository = chatDeps?.chatRepository ?? null;
    const moderationService = chatDeps?.moderationService ?? null;
    if (!chatRepository || !moderationService || !matchRepository || !chatDeps?.rateLimiter) {
      res.status(503).json({
        error: 'Chat moderation service is temporarily unavailable',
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

    const parsed = postChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid chat message',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        requestId: req.requestId,
      });
      return;
    }

    // Apply atomic sliding-window rate limit BEFORE any database or AI call.
    const limitResult = chatDeps.rateLimiter.consumeAsync
      ? await chatDeps.rateLimiter.consumeAsync(userId)
      : chatDeps.rateLimiter.consume(userId);
    if (!limitResult.allowed) {
      res.setHeader('Retry-After', String(limitResult.retryAfterSeconds));
      res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 messages per 10 seconds',
        retryAfterSeconds: limitResult.retryAfterSeconds,
        requestId: req.requestId,
      });
      return;
    }

    try {
      const match = await matchRepository.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
        return;
      }

      const modResult = await moderationService.moderate(parsed.data.text);
      if (modResult.source === 'provider_unavailable') {
        if (modResult.retryAfterMs) {
          res.setHeader('Retry-After', String(Math.ceil(modResult.retryAfterMs / 1000)));
        }
        res.status(503).json({
          error: 'Moderation service is temporarily unavailable. Please try again shortly.',
          code: 'MODERATION_UNAVAILABLE',
          requestId: req.requestId,
        });
        return;
      }

      if (!modResult.decision.allowed) {
        res.status(422).json({
          error: 'Message blocked by chat moderation policy',
          category: modResult.decision.category,
          reasonCode: modResult.decision.reasonCode,
          moderationSource: modResult.source,
          requestId: req.requestId,
        });
        return;
      }

      const persisted = await chatRepository.insertApprovedMessage({
        matchId,
        userId,
        text: parsed.data.text,
        moderationReason: `${modResult.source}:${modResult.decision.reasonCode}`,
      });

      if (chatDeps.onChatBroadcast) {
        chatDeps.onChatBroadcast({
          type: 'chat_message',
          matchId,
          message: persisted,
        });
      }

      res.status(201).json({
        message: persisted,
        moderationSource: modResult.source,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/commentary', async (req, res, next) => {
    const commentaryRepository = intelligenceDeps?.commentaryRepository ?? null;
    if (!commentaryRepository || !matchRepository) {
      res.status(503).json({
        error: 'Commentary service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const parsedLimit = commentaryLimitSchema.safeParse(req.query.limit ?? 20);
    if (!parsedLimit.success) {
      res.status(400).json({
        error: 'Query parameter "limit" must be an integer between 1 and 50',
        requestId: req.requestId,
      });
      return;
    }

    let beforeSeq: number | undefined;
    if (req.query.beforeSeq !== undefined && req.query.beforeSeq !== '') {
      const parsedBefore = beforeSeqSchema.safeParse(req.query.beforeSeq);
      if (!parsedBefore.success) {
        res.status(400).json({
          error: 'Query parameter "beforeSeq" must be a positive integer',
          requestId: req.requestId,
        });
        return;
      }
      beforeSeq = parsedBefore.data;
    }

    try {
      const match = await matchRepository.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
        return;
      }

      const payload = await commentaryRepository.listCommentary({
        matchId,
        limit: parsedLimit.data,
        beforeSeq,
      });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/ask', async (req, res, next) => {
    const askService = intelligenceDeps?.askService ?? null;
    if (!askService) {
      res.status(503).json({
        error: 'Ask the Match service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match ID', requestId: req.requestId });
      return;
    }

    const parsed = askRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid question payload',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        requestId: req.requestId,
      });
      return;
    }

    try {
      const response = await askService.answerQuestion(matchId, parsed.data.question, {
        ...(parsed.data.asOfSeq !== undefined ? { asOfSeq: parsed.data.asOfSeq } : {}),
      });
      res.status(200).json(response);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('MATCH_NOT_FOUND:')) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/summaries', async (req, res, next) => {
    const summaryService = intelligenceDeps?.summaryService ?? null;
    if (!summaryService) {
      res.status(503).json({
        error: 'Summary service is temporarily unavailable',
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
      const data = await summaryService.listSummaries(matchId);
      res.status(200).json(data);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('MATCH_NOT_FOUND:')) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
        return;
      }
      next(err);
    }
  });

  const catchUpAuth: RequestHandler = optionalAuthenticate ?? ((_req, _res, next) => next());

  router.get('/:id/catch-up', catchUpAuth, async (req, res, next) => {
    const summaryService = intelligenceDeps?.summaryService ?? null;
    if (!summaryService) {
      res.status(503).json({
        error: 'Catch-up service is temporarily unavailable',
        requestId: req.requestId,
      });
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

    let throughSeq: number | undefined;
    if (req.query.through !== undefined && req.query.through !== '') {
      const parsedThrough = throughQuerySchema.safeParse(req.query.through);
      if (!parsedThrough.success) {
        res.status(400).json({
          error: 'Query parameter "through" must be a non-negative integer',
          requestId: req.requestId,
        });
        return;
      }
      throughSeq = parsedThrough.data;
    }

    try {
      const data = await summaryService.getCatchUp(matchId, parsedSince.data, {
        throughSeq,
        userId: req.user?.id,
      });
      res.status(200).json(data);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('MATCH_NOT_FOUND:')) {
        res.status(404).json({ error: `Match not found: ${matchId}`, requestId: req.requestId });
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
