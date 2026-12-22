import type { RequestHandler } from 'express';
import type { ApiErrorResponse } from '@krikbuzz/shared';

/**
 * Returns structured JSON 404 responses for unknown /api routes.
 */
export const apiNotFoundHandler: RequestHandler = (req, res) => {
  const body: ApiErrorResponse = {
    error: `Route not found: ${req.method} ${req.originalUrl}`,
    requestId: req.requestId,
  };
  res.status(404).json(body);
};
