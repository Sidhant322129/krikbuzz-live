import { Router, type RequestHandler } from 'express';
import {
  pushSubscriptionRequestSchema,
  pushUnsubscribeRequestSchema,
  type PushConfigResponse,
} from '@krikbuzz/shared';
import type { PushRepository } from '../repositories/push.repository.js';
import type { PushService } from '../services/push.service.js';

export function createPushRouter(
  pushRepository: PushRepository | null,
  pushService: PushService | null,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.get('/config', (_req, res) => {
    const body: PushConfigResponse = {
      enabled: Boolean(pushService?.enabled),
      publicKey: pushService?.publicKey ?? null,
    };
    res.status(200).json(body);
  });

  router.post('/subscribe', authenticate, async (req, res, next) => {
    if (!pushRepository) {
      res.status(503).json({
        error: 'Push notification service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required', requestId: req.requestId });
      return;
    }

    const parsed = pushSubscriptionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid push subscription payload',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        requestId: req.requestId,
      });
      return;
    }

    try {
      const saved = await pushRepository.upsertSubscription(userId, parsed.data);
      res.status(201).json({ subscribed: true, id: saved.id });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/subscribe', authenticate, async (req, res, next) => {
    if (!pushRepository) {
      res.status(503).json({
        error: 'Push notification service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Authentication required', requestId: req.requestId });
      return;
    }

    const parsed = pushUnsubscribeRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid unsubscribe payload',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const removed = await pushRepository.removeSubscription(userId, parsed.data.endpoint);
      res.status(200).json({ unsubscribed: true, removed });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
