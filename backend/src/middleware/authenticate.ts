import type { RequestHandler } from 'express';
import type { PublicUser } from '@krikbuzz/shared';
import type { UserRepository } from '../repositories/user.repository.js';
import { verifyAccessToken, type TokenConfig } from '../utils/token.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export function createAuthenticateMiddleware(
  userRepository: UserRepository | null,
  tokenConfig: TokenConfig,
): RequestHandler {
  return async (req, res, next) => {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'Authentication required',
        requestId: req.requestId,
      });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({
        error: 'Authentication required',
        requestId: req.requestId,
      });
      return;
    }

    let claims;
    try {
      claims = verifyAccessToken(token, tokenConfig);
    } catch {
      res.status(401).json({
        error: 'Invalid or expired token',
        requestId: req.requestId,
      });
      return;
    }

    if (!userRepository) {
      res.status(503).json({
        error: 'Authentication service is temporarily unavailable',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const user = await userRepository.findById(claims.sub);
      if (!user) {
        res.status(401).json({
          error: 'Authentication required',
          requestId: req.requestId,
        });
        return;
      }

      req.user = {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Optional auth middleware for public endpoints that safely enrich responses
 * with the caller's own private data when a valid Bearer token is provided.
 * Guests and invalid/expired tokens proceed cleanly with req.user undefined.
 */
export function createOptionalAuthenticateMiddleware(
  userRepository: UserRepository | null,
  tokenConfig: TokenConfig,
): RequestHandler {
  return async (req, _res, next) => {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ') || !userRepository) {
      next();
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next();
      return;
    }

    try {
      const claims = verifyAccessToken(token, tokenConfig);
      const user = await userRepository.findById(claims.sub);
      if (user) {
        req.user = {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
        };
      }
    } catch {
      // Guest fallback on invalid/expired token; never leak auth error details.
    }
    next();
  };
}
