import { createClient } from 'redis';
import type { Logger } from '../../utils/logger.js';

// Atomic daily neuron reservation matching Cloudflare's UTC midnight free-tier reset.
// Keys: [neuronDayKey]
// Args: [reserveScaled, capScaled, ttlMs]
const RESERVE_NEURONS_LUA = `
local key = KEYS[1]
local reserve = tonumber(ARGV[1])
local cap = tonumber(ARGV[2])
local ttlMs = tonumber(ARGV[3])

local cur = tonumber(redis.call('GET', key) or '0')
if (cur + reserve) > cap then
  return {0, cur}
end

local updated = redis.call('INCRBY', key, reserve)
if redis.call('PTTL', key) < 0 then
  redis.call('PEXPIRE', key, ttlMs)
end
return {1, updated}
`;

// Settles a prior reservation to actual measured consumption without letting the counter go negative.
// Keys: [neuronDayKey]
// Args: [deltaScaled, ttlMs]
const SETTLE_NEURONS_LUA = `
local key = KEYS[1]
local delta = tonumber(ARGV[1])
local ttlMs = tonumber(ARGV[2])

local cur = tonumber(redis.call('GET', key) or '0')
local nextVal = cur + delta
if nextVal < 0 then nextVal = 0 end
redis.call('SET', key, tostring(nextVal), 'PX', ttlMs)
return nextVal
`;

// Scale neurons by 1000 so Redis integer INCRBY preserves 0.001-neuron precision accurately.
const NEURON_SCALE = 1000;
const DAY_TTL_MS = 172_800_000; // 48h TTL for safe UTC rollover diagnostics.

function settlementDelta(reserved: number, actual: number): number {
  return Math.ceil(Math.max(0, actual) * NEURON_SCALE) - Math.round(reserved * NEURON_SCALE);
}

export function utcDayKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export interface CloudflareNeuronSnapshot {
  readonly usedToday: number;
  readonly maxPerDay: number;
  readonly remainingToday: number;
  readonly isDistributed: boolean;
  readonly utcDay: string;
}

export interface CloudflareNeuronBudget {
  readonly isDistributed: boolean;
  readonly maxNeuronsPerDay: number;
  reserve(
    estimatedNeurons: number,
    nowMs?: number,
  ): Promise<{ allowed: boolean; reserved: number; utcDay: string }>;
  settle(reserved: number, actualNeurons: number, utcDay?: string): Promise<void>;
  getSnapshot(nowMs?: number): CloudflareNeuronSnapshot;
  close(): Promise<void>;
}

/**
 * Coordinates Cloudflare Workers AI daily neuron usage (UTC day boundary) with a hard
 * safety ceiling strictly below the 10,000 neurons/day free allocation.
 * Uses atomic Redis Lua reservation+settlement when REDIS_URL is configured and
 * skips Cloudflare on Redis failure. Only standalone mode uses a local budget.
 */
export async function createCloudflareNeuronBudget(options: {
  maxNeuronsPerDay: number;
  redisUrl?: string;
  keyPrefix?: string;
  logger: Logger;
}): Promise<CloudflareNeuronBudget> {
  const maxNeuronsPerDay = Math.min(Math.max(1, Math.floor(options.maxNeuronsPerDay)), 10_000);
  const capScaled = maxNeuronsPerDay * NEURON_SCALE;
  const keyPrefix = options.keyPrefix ?? 'krikbuzz:aiquota:cloudflare:neurons:';

  let localDay = utcDayKey();
  let localUsedScaled = 0;

  const ensureLocalDay = (day: string): void => {
    if (day !== localDay) {
      localDay = day;
      localUsedScaled = 0;
    }
  };

  const reserveLocal = (reserveScaled: number, day: string): boolean => {
    ensureLocalDay(day);
    if (localUsedScaled + reserveScaled > capScaled) {
      return false;
    }
    localUsedScaled += reserveScaled;
    return true;
  };

  const settleLocal = (deltaScaled: number, day: string): void => {
    // Never roll the active counter back for a late response from yesterday.
    if (day !== localDay) return;
    localUsedScaled = Math.max(0, localUsedScaled + deltaScaled);
  };

  const makeResult = (
    allowed: boolean,
    reservedScaled: number,
    utcDay: string,
  ): { allowed: boolean; reserved: number; utcDay: string } => ({
    allowed,
    reserved: allowed ? reservedScaled / NEURON_SCALE : 0,
    utcDay,
  });

  if (!options.redisUrl) {
    return {
      isDistributed: false,
      maxNeuronsPerDay,
      async reserve(estimatedNeurons, nowMs = Date.now()) {
        const day = utcDayKey(nowMs);
        const reserveScaled = Math.max(1, Math.ceil(Math.max(0, estimatedNeurons) * NEURON_SCALE));
        return makeResult(reserveLocal(reserveScaled, day), reserveScaled, day);
      },
      async settle(reserved, actualNeurons, utcDay = utcDayKey()) {
        const deltaScaled = settlementDelta(reserved, actualNeurons);
        settleLocal(deltaScaled, utcDay);
      },
      getSnapshot(nowMs = Date.now()) {
        const day = utcDayKey(nowMs);
        ensureLocalDay(day);
        const usedToday = Number((localUsedScaled / NEURON_SCALE).toFixed(3));
        return {
          usedToday,
          maxPerDay: maxNeuronsPerDay,
          remainingToday: Number(Math.max(0, maxNeuronsPerDay - usedToday).toFixed(3)),
          isDistributed: false,
          utcDay: day,
        };
      },
      async close() {
        // no-op
      },
    };
  }

  let connected = false;
  const client = createClient({
    url: options.redisUrl,
    disableOfflineQueue: true,
    commandOptions: { timeout: 1500 },
  });
  client.on('ready', () => {
    connected = true;
    options.logger.info('Redis Cloudflare neuron budget coordinator ready', { keyPrefix });
  });
  client.on('error', () => {
    connected = false;
    options.logger.warn('Cloudflare budget unavailable, skipping new reservations');
  });
  // Redis reconnects in the background. Never hold up simulator startup.
  await Promise.race([
    client.connect().catch(() => {
      connected = false;
    }),
    new Promise<void>((resolve) => setTimeout(resolve, 1500).unref()),
  ]);

  return {
    get isDistributed() {
      return connected && client.isReady;
    },
    maxNeuronsPerDay,
    async reserve(estimatedNeurons, nowMs = Date.now()) {
      const day = utcDayKey(nowMs);
      const reserveScaled = Math.max(1, Math.ceil(Math.max(0, estimatedNeurons) * NEURON_SCALE));
      if (!connected || !client.isReady) {
        return makeResult(false, reserveScaled, day);
      }
      try {
        const raw = (await client.eval(RESERVE_NEURONS_LUA, {
          keys: [`${keyPrefix}${day}`],
          arguments: [String(reserveScaled), String(capScaled), String(DAY_TTL_MS)],
        })) as [number, number];
        const allowed = Number(raw[0]) === 1;
        ensureLocalDay(day);
        localUsedScaled = Math.max(0, Number(raw[1]) || 0);
        return makeResult(allowed, reserveScaled, day);
      } catch {
        options.logger.warn('Cloudflare budget reserve failed, skipping provider');
        return makeResult(false, reserveScaled, day);
      }
    },
    async settle(reserved, actualNeurons, utcDay = utcDayKey()) {
      const deltaScaled = settlementDelta(reserved, actualNeurons);
      if (deltaScaled === 0) return;
      if (!connected || !client.isReady) {
        // Redis already holds the full reservation.
        return;
      }
      try {
        const updated = Number(
          await client.eval(SETTLE_NEURONS_LUA, {
            keys: [`${keyPrefix}${utcDay}`],
            arguments: [String(deltaScaled), String(DAY_TTL_MS)],
          }),
        );
        if (utcDay === localDay && Number.isFinite(updated)) {
          localUsedScaled = Math.max(0, updated);
        }
      } catch {
        // A timed-out SET may have run. Never retry a non-idempotent adjustment.
        options.logger.warn('Cloudflare budget settlement unconfirmed');
      }
    },
    getSnapshot(nowMs = Date.now()) {
      const day = utcDayKey(nowMs);
      ensureLocalDay(day);
      const usedToday = Number((localUsedScaled / NEURON_SCALE).toFixed(3));
      return {
        usedToday,
        maxPerDay: maxNeuronsPerDay,
        remainingToday: Number(Math.max(0, maxNeuronsPerDay - usedToday).toFixed(3)),
        isDistributed: connected && client.isReady,
        utcDay: day,
      };
    },
    async close() {
      connected = false;
      if (client.isOpen) {
        client.destroy();
      }
    },
  };
}
