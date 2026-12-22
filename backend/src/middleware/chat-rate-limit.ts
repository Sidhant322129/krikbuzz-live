import { CHAT_RATE_LIMIT_MAX, CHAT_RATE_LIMIT_WINDOW_MS } from '@krikbuzz/shared';

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export interface SlidingWindowRateLimiter {
  consume(key: string, nowMs?: number): RateLimitResult;
  size(): number;
  clear(): void;
}

export interface SlidingWindowOptions {
  maxRequests?: number;
  windowMs?: number;
  maxKeys?: number;
}

/**
 * Atomic single-instance sliding-window rate limiter.
 * - Default: 5 requests per rolling 10,000ms window per authenticated userId.
 * - Synchronous check-and-record inside JS single event loop guarantees concurrent
 *   requests cannot bypass the limit.
 * - Bounded maxKeys prevents unbounded memory growth.
 */
export function createSlidingWindowRateLimiter(
  options: SlidingWindowOptions = {},
): SlidingWindowRateLimiter {
  const maxRequests = options.maxRequests ?? CHAT_RATE_LIMIT_MAX;
  const windowMs = options.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
  const maxKeys = options.maxKeys ?? 10_000;

  const buckets = new Map<string, number[]>();

  function pruneExpired(nowMs: number): void {
    const cutoff = nowMs - windowMs;
    for (const [k, timestamps] of buckets.entries()) {
      const kept = timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) buckets.delete(k);
      else buckets.set(k, kept);
    }
  }

  return {
    consume(key: string, nowMs: number = Date.now()): RateLimitResult {
      if (buckets.size >= maxKeys && !buckets.has(key)) {
        pruneExpired(nowMs);
        if (buckets.size >= maxKeys) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) buckets.delete(oldestKey);
        }
      }

      const cutoff = nowMs - windowMs;
      const existing = buckets.get(key) ?? [];
      const active = existing.filter((t) => t > cutoff);

      if (active.length >= maxRequests) {
        buckets.set(key, active);
        const oldest = active[0]!;
        const retryMs = Math.max(1, oldest + windowMs - nowMs);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.ceil(retryMs / 1000),
        };
      }

      active.push(nowMs);
      buckets.set(key, active);

      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - active.length),
        retryAfterSeconds: 0,
      };
    },

    size(): number {
      return buckets.size;
    },

    clear(): void {
      buckets.clear();
    },
  };
}
