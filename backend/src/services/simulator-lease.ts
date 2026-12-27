import crypto from 'node:crypto';
import { createClient } from 'redis';
import type { Logger } from '../utils/logger.js';

const RENEW_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
end
return 0
`;

const RELEASE_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export interface SimulatorLeaderLease {
  readonly ownerId: string;
  readonly isLeader: boolean;
  tryAcquire(): Promise<boolean>;
  renew(): Promise<boolean>;
  release(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Renewable owner-bound Redis leader lease for multi-instance simulator coordination (G1).
 * Note: PostgreSQL row locking (SELECT ... FOR UPDATE) + NOW() >= next_delivery_at remain
 * the authoritative single-writer fencing guard even if a lease expires or Redis disconnects.
 */
export async function createRedisSimulatorLease(options: {
  redisUrl?: string;
  matchId: string;
  ownerId?: string;
  ttlMs?: number;
  /**
   * When true, renews the held lease on a background timer (~ttlMs/3) so tick execution
   * does not pay a serialized Redis EVAL round-trip before every PostgreSQL transaction.
   * PostgreSQL SELECT ... FOR UPDATE + NOW() >= next_delivery_at remain authoritative.
   */
  autoRenew?: boolean;
  keyPrefix?: string;
  logger: Logger;
}): Promise<SimulatorLeaderLease> {
  const ownerId = options.ownerId ?? crypto.randomUUID();
  const ttlMs = Math.max(2000, Math.floor(options.ttlMs ?? 8000));
  const autoRenew = Boolean(options.autoRenew);
  const renewEveryMs = Math.max(1000, Math.floor(ttlMs / 3));
  const prefix = options.keyPrefix ?? 'krikbuzz:';
  const key = `${prefix}simulator:leader:${options.matchId}`;

  if (!options.redisUrl) {
    // Single-instance mode: always holds leadership locally; DB lock guards writes.
    return {
      ownerId,
      isLeader: true,
      async tryAcquire() {
        return true;
      },
      async renew() {
        return true;
      },
      async release() {
        // no-op
      },
      async close() {
        // no-op
      },
    };
  }

  let connected = false;
  let held = false;
  let renewTimer: NodeJS.Timeout | null = null;
  let closing = false;
  const stopRenewTimer = (): void => {
    if (renewTimer) {
      clearInterval(renewTimer);
      renewTimer = null;
    }
  };
  const client = createClient({ url: options.redisUrl });
  client.on('ready', () => {
    connected = true;
    options.logger.info('Redis simulator lease ready', { matchId: options.matchId });
  });
  client.on('error', (err) => {
    connected = false;
    held = false;
    stopRenewTimer();
    options.logger.warn('Redis simulator lease error', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  });

  try {
    await client.connect();
    connected = true;
  } catch (err) {
    options.logger.warn('Redis simulator lease unavailable; falling back to DB row lock guard', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
    if (client.isOpen) await client.quit().catch(() => undefined);
    return {
      ownerId,
      isLeader: true,
      async tryAcquire() {
        return true;
      },
      async renew() {
        return true;
      },
      async release() {
        // no-op
      },
      async close() {
        // no-op
      },
    };
  }

  const renew = async (): Promise<boolean> => {
    if (!connected || !client.isOpen) {
      held = false;
      stopRenewTimer();
      return false;
    }
    try {
      const res = Number(
        await client.eval(RENEW_LEASE_LUA, {
          keys: [key],
          arguments: [ownerId, String(ttlMs)],
        }),
      );
      held = res === 1;
      if (!held) stopRenewTimer();
      return held;
    } catch {
      held = false;
      stopRenewTimer();
      return false;
    }
  };

  const ensureRenewTimer = (): void => {
    if (!autoRenew || closing || renewTimer || !held) return;
    renewTimer = setInterval(() => {
      if (!held || closing) {
        stopRenewTimer();
        return;
      }
      void renew();
    }, renewEveryMs);
    renewTimer.unref?.();
  };

  const release = async (): Promise<void> => {
    stopRenewTimer();
    if (!connected || !client.isOpen || !held) {
      held = false;
      return;
    }
    try {
      await client.eval(RELEASE_LEASE_LUA, {
        keys: [key],
        arguments: [ownerId],
      });
    } catch {
      // Lease will expire automatically via TTL.
    } finally {
      held = false;
    }
  };

  return {
    ownerId,
    get isLeader() {
      return held;
    },
    async tryAcquire(): Promise<boolean> {
      if (!connected || !client.isOpen) return true; // degrade to DB row lock authority
      try {
        const res = await client.set(key, ownerId, { NX: true, PX: ttlMs });
        held = res === 'OK';
        if (held) ensureRenewTimer();
        else stopRenewTimer();
        return held;
      } catch {
        stopRenewTimer();
        return false;
      }
    },
    renew,
    release,
    async close(): Promise<void> {
      closing = true;
      await release();
      connected = false;
      if (client.isOpen) {
        await client.quit().catch(() => undefined);
      }
    },
  };
}
