import crypto from 'node:crypto';
import { createClient } from 'redis';
import { CHAT_RATE_LIMIT_MAX, CHAT_RATE_LIMIT_WINDOW_MS } from '@krikbuzz/shared';
import type { Logger } from '../utils/logger.js';

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export interface SlidingWindowRateLimiter {
  consume(key: string, nowMs?: number): RateLimitResult;
  consumeAsync?(key: string, nowMs?: number): Promise<RateLimitResult>;
  size(): number;
  clear(): void;
  close?(): Promise<void>;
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

// Atomic Redis sliding-window Lua script: removes expired entries, checks count,
// appends unique member only when allowed, refreshes TTL, and returns [allowed, count, oldestMs].
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = nowMs - windowMs

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local current = redis.call('ZCARD', key)
if current >= maxRequests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = nowMs
  if oldest and #oldest >= 2 then
    oldestScore = tonumber(oldest[2])
  end
  redis.call('PEXPIRE', key, windowMs)
  return {0, current, oldestScore}
end

redis.call('ZADD', key, nowMs, member)
redis.call('PEXPIRE', key, windowMs)
return {1, current + 1, nowMs}
`;

/**
 * Multi-instance Redis-backed atomic sliding-window rate limiter (G1).
 * Shares the exact 5/10s rolling window across all backend instances.
 * Falls back transparently to the local in-memory limiter if Redis is unavailable.
 */
export async function createRedisSlidingWindowRateLimiter(options: {
  redisUrl?: string;
  keyPrefix?: string;
  maxRequests?: number;
  windowMs?: number;
  logger: Logger;
}): Promise<SlidingWindowRateLimiter> {
  const maxRequests = options.maxRequests ?? CHAT_RATE_LIMIT_MAX;
  const windowMs = options.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
  const keyPrefix = options.keyPrefix ?? 'krikbuzz:ratelimit:chat:';
  const fallback = createSlidingWindowRateLimiter({ maxRequests, windowMs });

  if (!options.redisUrl) {
    return fallback;
  }

  let connected = false;
  const client = createClient({ url: options.redisUrl });
  client.on('ready', () => {
    connected = true;
    options.logger.info('Redis shared chat rate limiter ready', { keyPrefix });
  });
  client.on('error', (err) => {
    connected = false;
    options.logger.warn('Redis rate-limiter error; using local fallback window', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  });

  try {
    await client.connect();
    connected = true;
    options.logger.info('Redis shared chat rate limiter connected', { keyPrefix });
  } catch (err) {
    options.logger.warn('Redis rate-limiter unavailable; continuing with local limiter', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
    if (client.isOpen) await client.quit().catch(() => undefined);
    return fallback;
  }

  return {
    consume(key: string, nowMs: number = Date.now()): RateLimitResult {
      return fallback.consume(key, nowMs);
    },

    async consumeAsync(key: string, nowMs: number = Date.now()): Promise<RateLimitResult> {
      if (!connected || !client.isOpen) {
        return fallback.consume(key, nowMs);
      }
      try {
        const redisKey = `${keyPrefix}${key}`;
        const member = `${nowMs}:${crypto.randomBytes(4).toString('hex')}`;
        const raw = (await client.eval(SLIDING_WINDOW_LUA, {
          keys: [redisKey],
          arguments: [String(nowMs), String(windowMs), String(maxRequests), member],
        })) as [number, number, number];
        const allowed = Number(raw[0]) === 1;
        const count = Number(raw[1]);
        const oldestMs = Number(raw[2]);
        if (!allowed) {
          const retryMs = Math.max(1, oldestMs + windowMs - nowMs);
          return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: Math.ceil(retryMs / 1000),
          };
        }
        return {
          allowed: true,
          remaining: Math.max(0, maxRequests - count),
          retryAfterSeconds: 0,
        };
      } catch (err) {
        options.logger.warn('Redis rate-limiter eval failed; falling back locally', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return fallback.consume(key, nowMs);
      }
    },

    size(): number {
      return fallback.size();
    },

    clear(): void {
      fallback.clear();
    },

    async close(): Promise<void> {
      connected = false;
      if (client.isOpen) {
        await client.quit().catch(() => undefined);
      }
    },
  };
}
