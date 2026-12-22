import rateLimit from 'express-rate-limit';

export interface AuthRateLimitOptions {
  windowMs?: number;
  max?: number;
}

export function createAuthRateLimiter(options: AuthRateLimitOptions = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    max: options.max ?? 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many authentication attempts. Please try again shortly.',
    },
  });
}
