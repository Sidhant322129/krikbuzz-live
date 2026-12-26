import crypto from 'node:crypto';
import { createClient } from 'redis';
import type { Logger } from '../../utils/logger.js';
import {
  AiQuotaManager,
  loadAiQuotaConfigFromEnv,
  type AiQuotaConfig,
  type AiWorkload,
} from './ai.quota.js';

// Atomic multi-instance AI quota check across BOTH workload (RPM/RPD) and provider-wide (RPM/RPD).
// Keys: [workloadMin, workloadDay, globalMin, globalDay]
// Args: [nowMs, minWindowMs, dayWindowMs, wlRpm, wlRpd, glRpm, glRpd, member]
const CONSUME_AI_QUOTA_LUA = `
local wlMinKey = KEYS[1]
local wlDayKey = KEYS[2]
local glMinKey = KEYS[3]
local glDayKey = KEYS[4]

local nowMs = tonumber(ARGV[1])
local minWin = tonumber(ARGV[2])
local dayWin = tonumber(ARGV[3])
local wlRpm = tonumber(ARGV[4])
local wlRpd = tonumber(ARGV[5])
local glRpm = tonumber(ARGV[6])
local glRpd = tonumber(ARGV[7])
local member = ARGV[8]

local minCut = nowMs - minWin
local dayCut = nowMs - dayWin

redis.call('ZREMRANGEBYSCORE', wlMinKey, '-inf', minCut)
redis.call('ZREMRANGEBYSCORE', wlDayKey, '-inf', dayCut)
redis.call('ZREMRANGEBYSCORE', glMinKey, '-inf', minCut)
redis.call('ZREMRANGEBYSCORE', glDayKey, '-inf', dayCut)

if redis.call('ZCARD', wlMinKey) >= wlRpm then return {0, 'workload_rpm'} end
if redis.call('ZCARD', wlDayKey) >= wlRpd then return {0, 'workload_rpd'} end
if redis.call('ZCARD', glMinKey) >= glRpm then return {0, 'provider_rpm'} end
if redis.call('ZCARD', glDayKey) >= glRpd then return {0, 'provider_rpd'} end

redis.call('ZADD', wlMinKey, nowMs, member)
redis.call('PEXPIRE', wlMinKey, minWin)
redis.call('ZADD', wlDayKey, nowMs, member)
redis.call('PEXPIRE', wlDayKey, dayWin)
redis.call('ZADD', glMinKey, nowMs, member)
redis.call('PEXPIRE', glMinKey, minWin)
redis.call('ZADD', glDayKey, nowMs, member)
redis.call('PEXPIRE', glDayKey, dayWin)

return {1, 'ok'}
`;

export interface DistributedAiQuotaCoordinator {
  readonly local: AiQuotaManager;
  readonly isDistributed: boolean;
  tryConsumeDistributed(workload: AiWorkload, nowMs?: number): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Coordinates per-workload and provider-wide AI quotas atomically across multiple
 * backend instances when REDIS_URL is configured (G1 + M6).
 * Transparently degrades to the in-memory AiQuotaManager when Redis is unset or down.
 */
export async function createRedisAiQuotaCoordinator(options: {
  redisUrl?: string;
  keyPrefix?: string;
  config?: AiQuotaConfig;
  /** Skip this provider while a configured shared quota store is unavailable. */
  requireSharedQuota?: boolean;
  logger: Logger;
}): Promise<DistributedAiQuotaCoordinator> {
  const config = options.config ?? loadAiQuotaConfigFromEnv();
  const local = new AiQuotaManager(config);
  const keyPrefix = options.keyPrefix ?? 'krikbuzz:aiquota:';

  if (!options.redisUrl) {
    return {
      local,
      isDistributed: false,
      async tryConsumeDistributed(workload, nowMs) {
        return local.tryConsume(workload, nowMs);
      },
      async close() {
        // no-op
      },
    };
  }

  let connected = false;
  const client = createClient({
    url: options.redisUrl,
    ...(options.requireSharedQuota
      ? { disableOfflineQueue: true, commandOptions: { timeout: 1500 } }
      : {}),
  });
  client.on('ready', () => {
    connected = true;
    options.logger.info('Redis distributed AI quota coordinator ready', { keyPrefix });
  });
  client.on('error', () => {
    connected = false;
    options.logger.warn(
      options.requireSharedQuota
        ? 'Shared AI quota unavailable, skipping provider'
        : 'Redis AI quota coordinator error, using local quota guard',
    );
  });

  const connection = client.connect().catch(() => {
    connected = false;
    options.logger.warn('Redis AI quota coordinator unavailable');
  });
  if (options.requireSharedQuota) {
    await Promise.race([
      connection,
      new Promise<void>((resolve) => setTimeout(resolve, 1500).unref()),
    ]);
  } else {
    await connection;
  }

  const tryConsumeDistributed = async (
    workload: AiWorkload,
    nowMs: number = Date.now(),
  ): Promise<boolean> => {
    if (!connected || !client.isReady) {
      if (options.requireSharedQuota) return false;
      return local.tryConsume(workload, nowMs);
    }
    const wl = config.budgets[workload] ?? { maxPerMinute: 2, maxPerDay: 40 };
    const gl = config.providerCap ?? { maxPerMinute: 15, maxPerDay: 500 };
    const member = `${nowMs}:${crypto.randomBytes(4).toString('hex')}`;
    try {
      const raw = (await client.eval(CONSUME_AI_QUOTA_LUA, {
        keys: [
          `${keyPrefix}${workload}:min`,
          `${keyPrefix}${workload}:day`,
          `${keyPrefix}global:min`,
          `${keyPrefix}global:day`,
        ],
        arguments: [
          String(nowMs),
          '60000',
          '86400000',
          String(wl.maxPerMinute),
          String(wl.maxPerDay),
          String(gl.maxPerMinute),
          String(gl.maxPerDay),
          member,
        ],
      })) as [number, string];
      const ok = Number(raw[0]) === 1;
      local.recordDistributedDecision(workload, ok, nowMs);
      return ok;
    } catch (err) {
      if (options.requireSharedQuota) return false;
      options.logger.warn('Redis AI quota eval failed; falling back to local budget', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      return local.tryConsume(workload, nowMs);
    }
  };

  local.tryConsumeAsync = tryConsumeDistributed;

  return {
    local,
    get isDistributed() {
      return connected && client.isOpen;
    },
    tryConsumeDistributed,
    async close(): Promise<void> {
      connected = false;
      if (client.isOpen) {
        if (options.requireSharedQuota) {
          client.destroy();
          return;
        }
        await client.quit().catch(() => undefined);
      }
    },
  };
}
