import crypto from 'node:crypto';
import { createClient } from 'redis';
import type { BallWsMessage } from '@krikbuzz/shared';
import type { NonBallBroadcastMessage } from './match-broadcaster.js';
import type { Logger } from '../utils/logger.js';

export const REDIS_REALTIME_CHANNEL = 'krikbuzz:realtime:events';

export const REDIS_ENVELOPE_VERSION = 1;

export interface RedisEnvelope {
  readonly version: typeof REDIS_ENVELOPE_VERSION;
  readonly originInstanceId: string;
  readonly kind: 'ball' | 'event';
  readonly payload: BallWsMessage | NonBallBroadcastMessage;
}

export interface RedisRealtimeBridge {
  readonly instanceId: string;
  readonly isConnected: boolean;
  publishBall(message: BallWsMessage): Promise<void>;
  publishMatchEvent(message: NonBallBroadcastMessage): Promise<void>;
  close(): Promise<void>;
}

export interface CreateRedisBridgeOptions {
  redisUrl?: string;
  channel?: string;
  instanceId?: string;
  logger: Logger;
  onRemoteBall: (message: BallWsMessage) => void;
  onRemoteMatchEvent: (message: NonBallBroadcastMessage) => void;
}

/**
 * Pure envelope parser & origin filter for cross-instance fan-out.
 * Returns null if malformed or originated by this same backend instance.
 */
export function parseRemoteRedisEnvelope(
  raw: string,
  localInstanceId: string,
): RedisEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as Partial<RedisEnvelope>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== REDIS_ENVELOPE_VERSION) return null;
    if (typeof parsed.originInstanceId !== 'string' || !parsed.originInstanceId) return null;
    if (parsed.originInstanceId === localInstanceId) return null;
    if (parsed.kind !== 'ball' && parsed.kind !== 'event') return null;
    if (!parsed.payload || typeof parsed.payload !== 'object') return null;
    return parsed as RedisEnvelope;
  } catch {
    return null;
  }
}

/**
 * Optional Redis Pub/Sub bridge for horizontal multi-instance WebSocket fan-out (G1).
 * - If REDIS_URL is unset, returns a no-op bridge (single-instance mode).
 * - If Redis temporarily drops, logs a warning and degrades gracefully without crashing /api or /ws.
 */
export async function createRedisRealtimeBridge(
  options: CreateRedisBridgeOptions,
): Promise<RedisRealtimeBridge> {
  const instanceId = options.instanceId ?? crypto.randomUUID();
  const channel = options.channel ?? REDIS_REALTIME_CHANNEL;

  if (!options.redisUrl) {
    return {
      instanceId,
      isConnected: false,
      async publishBall() {
        // Single-instance mode: no Redis configured.
      },
      async publishMatchEvent() {
        // Single-instance mode: no Redis configured.
      },
      async close() {
        // Nothing to close.
      },
    };
  }

  let pubReady = false;
  let subReady = false;
  const pubClient = createClient({ url: options.redisUrl });
  const subClient = pubClient.duplicate();

  pubClient.on('ready', () => {
    pubReady = true;
    if (subReady) {
      options.logger.info('Redis Pub/Sub realtime bridge recovered', { channel, instanceId });
    }
  });
  subClient.on('ready', () => {
    subReady = true;
    if (pubReady) {
      options.logger.info('Redis Pub/Sub realtime bridge recovered', { channel, instanceId });
    }
  });

  pubClient.on('error', (err) => {
    pubReady = false;
    options.logger.warn('Redis publisher error; continuing in degraded mode', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  });

  subClient.on('error', (err) => {
    subReady = false;
    options.logger.warn('Redis subscriber error; continuing in degraded mode', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  });

  try {
    await Promise.all([pubClient.connect(), subClient.connect()]);
    await subClient.subscribe(channel, (raw) => {
      const env = parseRemoteRedisEnvelope(raw, instanceId);
      if (!env) return;
      if (env.kind === 'ball') {
        options.onRemoteBall(env.payload as BallWsMessage);
      } else {
        options.onRemoteMatchEvent(env.payload as NonBallBroadcastMessage);
      }
    });
    pubReady = pubClient.isReady;
    subReady = subClient.isReady;
    options.logger.info('Redis Pub/Sub realtime bridge connected', {
      channel,
      instanceId,
    });
  } catch (err) {
    pubReady = false;
    subReady = false;
    options.logger.warn('Redis unavailable at startup; continuing in single-instance mode', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
    await Promise.allSettled([
      subClient.isOpen ? subClient.quit() : Promise.resolve(),
      pubClient.isOpen ? pubClient.quit() : Promise.resolve(),
    ]);
  }

  return {
    instanceId,
    get isConnected() {
      return pubReady && subReady && pubClient.isOpen && subClient.isOpen;
    },
    async publishBall(message: BallWsMessage): Promise<void> {
      if (!pubReady || !pubClient.isOpen) return;
      const envelope: RedisEnvelope = {
        version: REDIS_ENVELOPE_VERSION,
        originInstanceId: instanceId,
        kind: 'ball',
        payload: message,
      };
      try {
        await pubClient.publish(channel, JSON.stringify(envelope));
      } catch (err) {
        options.logger.warn('Redis publishBall failed; local WS broadcast unaffected', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    },
    async publishMatchEvent(message: NonBallBroadcastMessage): Promise<void> {
      if (!pubReady || !pubClient.isOpen) return;
      const envelope: RedisEnvelope = {
        version: REDIS_ENVELOPE_VERSION,
        originInstanceId: instanceId,
        kind: 'event',
        payload: message,
      };
      try {
        await pubClient.publish(channel, JSON.stringify(envelope));
      } catch (err) {
        options.logger.warn('Redis publishMatchEvent failed; local WS broadcast unaffected', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    },
    async close(): Promise<void> {
      pubReady = false;
      subReady = false;
      await Promise.allSettled([
        subClient.isOpen
          ? subClient
              .unsubscribe(channel)
              .catch(() => undefined)
              .then(() => subClient.quit())
              .catch(() => undefined)
          : Promise.resolve(),
        pubClient.isOpen ? pubClient.quit().catch(() => undefined) : Promise.resolve(),
      ]);
    },
  };
}
