import type { RequestHandler } from 'express';
import { loginRequestSchema, signupRequestSchema } from '@krikbuzz/shared';
import { AuthError, type AuthService } from '../services/auth.service.js';

export interface AuthController {
  signup: RequestHandler;
  login: RequestHandler;
  me: RequestHandler;
}

export function createAuthController(authService: AuthService): AuthController {
  return {
    signup: async (req, res, next) => {
      const parsed = signupRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid signup request',
          requestId: req.requestId,
          details: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        });
        return;
      }

      try {
        const result = await authService.signup(parsed.data);
        res.status(201).json(result);
      } catch (err) {
        if (err instanceof AuthError) {
          res.status(err.statusCode).json({ error: err.message, requestId: req.requestId });
          return;
        }
        next(err);
      }
    },

    login: async (req, res, next) => {
      const parsed = loginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid login request',
          requestId: req.requestId,
          details: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        });
        return;
      }

      try {
        const result = await authService.login(parsed.data);
        res.status(200).json(result);
      } catch (err) {
        if (err instanceof AuthError) {
          res.status(err.statusCode).json({ error: err.message, requestId: req.requestId });
          return;
        }
        next(err);
      }
    },

    me: async (req, res, next) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required', requestId: req.requestId });
        return;
      }
      try {
        const user = await authService.getMe(req.user.id);
        res.status(200).json({ user });
      } catch (err) {
        if (err instanceof AuthError) {
          res.status(err.statusCode).json({ error: err.message, requestId: req.requestId });
          return;
        }
        next(err);
      }
    },
  };
}
