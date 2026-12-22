import type { RequestHandler } from 'express';
import type { UserRole } from '@krikbuzz/shared';

export function authorize(...allowedRoles: UserRole[]): RequestHandler {
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({
        error: 'Authentication required',
        requestId: req.requestId,
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: 'Forbidden: insufficient permissions',
        requestId: req.requestId,
      });
      return;
    }

    next();
  };
}
