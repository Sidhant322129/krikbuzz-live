import { Router, type RequestHandler } from 'express';
import type { AuthController } from '../controllers/auth.controller.js';

export function createAuthRouter(
  controller: AuthController,
  authenticate: RequestHandler,
  rateLimiter: RequestHandler,
): Router {
  const router = Router();

  router.post('/signup', rateLimiter, controller.signup);
  router.post('/login', rateLimiter, controller.login);
  router.get('/me', authenticate, controller.me);

  return router;
}
