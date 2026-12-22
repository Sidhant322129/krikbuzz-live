import type { ErrorRequestHandler } from 'express';
import type { ApiErrorResponse } from '@krikbuzz/shared';
import type { Logger } from '../utils/logger.js';

interface HttpLikeError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

/**
 * Centralized Express error handler.
 * Maps malformed JSON payloads to HTTP 400 and never leaks stack traces in production.
 */
export function createErrorHandler(logger: Logger, isProduction: boolean): ErrorRequestHandler {
  return (err: HttpLikeError, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const isInvalidJson = err instanceof SyntaxError && err.type === 'entity.parse.failed';
    const rawStatus = isInvalidJson ? 400 : (err.statusCode ?? err.status ?? 500);
    const status = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

    logger.error('Request failed', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl,
      status,
      errorName: err.name,
      errorMessage: isProduction && status >= 500 ? 'Internal server error' : err.message,
      ...(isProduction ? {} : { stack: err.stack }),
    });

    const body: ApiErrorResponse = {
      error: isInvalidJson
        ? 'Invalid JSON payload'
        : isProduction && status >= 500
          ? 'Internal server error'
          : err.message || 'Internal server error',
      requestId: req.requestId,
    };

    res.status(status).json(body);
  };
}
