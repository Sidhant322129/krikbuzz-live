import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createClient } from 'redis';
import WebSocket from 'ws';
import { assertConnectedDatabaseIsTest, assertSafeLocalTestDbUrl } from './assert-test-db.mjs';

const PORT_A = Number(process.env.TEST_PORT_A ?? 3021);
const PORT_B = Number(process.env.TEST_PORT_B ?? 3022);
const CLIENTS_PER_SERVER = Number(process.env.CLIENTS_PER_SERVER ?? 25);
const TARGET_DELIVERIES = Number(process.env.TARGET_DELIVERIES ?? 6);
const DB_URL = assertSafeLocalTestDbUrl(
  process.env.TEST_DATABASE_URL || process.env.DATABASE_URL,
  'TEST_DATABASE_URL/DATABASE_URL',
);
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

function assertSafeLocalDb(urlStr) {
  assertSafeLocalTestDbUrl(urlStr, 'DATABASE_URL');
}

async function waitForHealth(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server on port ${port} did not become healthy in time`);
}

function spawnBackend(port, simulatorEnabled, keyPrefix) {
  return spawn(process.execPath, ['backend/dist/server.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      HOST: '127.0.0.1',
      DATABASE_URL: DB_URL,
      SUPABASE_CA_CERT_PATH: '',
      REDIS_URL,
      REDIS_KEY_PREFIX: keyPrefix,
      JWT_SECRET: 'local-redis-two-instance-test-secret-0123456789',
      AI_ENABLED: 'false',
      SIMULATOR_ENABLED: simulatorEnabled ? 'true' : 'false',
      SIMULATOR_INTERVAL_MS: '600',
      LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function verifySharedRedisRateLimitAndLease() {
  const { createRedisSlidingWindowRateLimiter } =
    await import('../backend/dist/middleware/chat-rate-limit.js');
  const { createRedisSimulatorLease } = await import('../backend/dist/services/simulator-lease.js');
  const { createRedisAiQuotaCoordinator } =
    await import('../backend/dist/services/ai/ai.quota.redis.js');
  const { createCloudflareNeuronBudget, utcDayKey } =
    await import('../backend/dist/services/ai/cloudflare.budget.js');
  const { createLogger } = await import('../backend/dist/utils/logger.js');
  const logger = createLogger('silent');

  // 1. Atomic shared 5/10s sliding-window chat rate limit across TWO instances
  const prefix = `krikbuzz:test:rl:${Date.now()}:`;
  const limiterA = await createRedisSlidingWindowRateLimiter({
    redisUrl: REDIS_URL,
    keyPrefix: prefix,
    logger,
  });
  const limiterB = await createRedisSlidingWindowRateLimiter({
    redisUrl: REDIS_URL,
    keyPrefix: prefix,
    logger,
  });

  const userKey = 'shared-fan-test';
  const now = Date.now();
  const r1 = await limiterA.consumeAsync(userKey, now);
  const r2 = await limiterB.consumeAsync(userKey, now + 100);
  const r3 = await limiterA.consumeAsync(userKey, now + 200);
  const r4 = await limiterB.consumeAsync(userKey, now + 300);
  const r5 = await limiterA.consumeAsync(userKey, now + 400);
  const r6 = await limiterB.consumeAsync(userKey, now + 500);

  assert.equal(r1.allowed && r2.allowed && r3.allowed && r4.allowed && r5.allowed, true);
  assert.equal(r6.allowed, false, '6th request across instance A+B must be rejected');
  assert.ok(r6.retryAfterSeconds >= 1);

  // Clean up test rate-limit key
  const cleanup = createClient({ url: REDIS_URL });
  await cleanup.connect();
  await cleanup.del(`${prefix}${userKey}`);

  // 2. Owner-bound renewable Redis leader lease + safe release + takeover
  const matchId = `lease-test-${Date.now()}`;
  const leaseA = await createRedisSimulatorLease({
    redisUrl: REDIS_URL,
    matchId,
    ownerId: 'owner-a',
    ttlMs: 3000,
    logger,
  });
  const leaseB = await createRedisSimulatorLease({
    redisUrl: REDIS_URL,
    matchId,
    ownerId: 'owner-b',
    ttlMs: 3000,
    logger,
  });

  assert.equal(await leaseA.tryAcquire(), true, 'Owner A acquires lease');
  assert.equal(await leaseB.tryAcquire(), false, 'Owner B blocked while A holds lease');
  assert.equal(await leaseA.renew(), true, 'Owner A renews own lease');
  assert.equal(await leaseB.renew(), false, 'Owner B cannot renew A lease');
  await leaseA.release();
  assert.equal(await leaseB.tryAcquire(), true, 'Owner B takes over after A releases');

  // 3. Distributed Redis AI quota coordinator sharing provider cap across 2 instances
  const aiPrefix = `krikbuzz:test:aiq:${Date.now()}:`;
  const aiCfg = {
    budgets: {
      moderation: { maxPerMinute: 2, maxPerDay: 10 },
      ask: { maxPerMinute: 2, maxPerDay: 10 },
      commentary: { maxPerMinute: 2, maxPerDay: 10 },
      summary: { maxPerMinute: 2, maxPerDay: 10 },
    },
    providerCap: { maxPerMinute: 3, maxPerDay: 3 },
  };
  const aiA = await createRedisAiQuotaCoordinator({
    redisUrl: REDIS_URL,
    keyPrefix: aiPrefix,
    config: aiCfg,
    logger,
  });
  const aiB = await createRedisAiQuotaCoordinator({
    redisUrl: REDIS_URL,
    keyPrefix: aiPrefix,
    config: aiCfg,
    logger,
  });
  const qNow = Date.now();
  assert.equal(await aiA.tryConsumeDistributed('commentary', qNow), true);
  assert.equal(await aiB.tryConsumeDistributed('ask', qNow + 10), true);
  assert.equal(await aiA.tryConsumeDistributed('moderation', qNow + 20), true);
  assert.equal(await aiB.tryConsumeDistributed('summary', qNow + 30), false);
  for (const k of [
    'commentary:min',
    'commentary:day',
    'ask:min',
    'ask:day',
    'moderation:min',
    'moderation:day',
    'global:min',
    'global:day',
  ]) {
    await cleanup.del(`${aiPrefix}${k}`);
  }
  await Promise.all([aiA.close(), aiB.close()]);

  // 4. Distributed Redis Cloudflare daily neuron budget shared atomically across 2 instances
  const cfPrefix = `krikbuzz:test:cfn:${Date.now()}:`;
  const cfA = await createCloudflareNeuronBudget({
    maxNeuronsPerDay: 5,
    redisUrl: REDIS_URL,
    keyPrefix: cfPrefix,
    logger,
  });
  const cfB = await createCloudflareNeuronBudget({
    maxNeuronsPerDay: 5,
    redisUrl: REDIS_URL,
    keyPrefix: cfPrefix,
    logger,
  });
  const rCf1 = await cfA.reserve(3);
  const rCf2 = await cfB.reserve(3);
  assert.equal(rCf1.allowed, true, 'Instance A reserves 3 of 5 neurons');
  assert.equal(rCf2.allowed, false, 'Instance B blocked when shared neuron cap exceeded');
  await cfA.settle(rCf1.reserved, 2.02, rCf1.utcDay);
  const rCf3 = await cfB.reserve(2.5);
  assert.equal(rCf3.allowed, true, 'Instance B succeeds after A settles down to 2.02 neurons');
  await cleanup.del(`${cfPrefix}${utcDayKey()}`);
  await Promise.all([cfA.close(), cfB.close()]);

  await leaseB.release();
  await cleanup.del(`krikbuzz:simulator:leader:${matchId}`);
  await Promise.all([
    limiterA.close?.(),
    limiterB.close?.(),
    leaseA.close(),
    leaseB.close(),
    cleanup.quit(),
  ]);

  return {
    sharedRateLimitPassed: true,
    leaderLeaseTakeoverPassed: true,
    distributedAiQuotaPassed: true,
    distributedCloudflareNeuronsPassed: true,
  };
}

async function main() {
  assertSafeLocalDb(DB_URL);
  const pgMod = await import('pg');
  const Pool = pgMod.default?.Pool ?? pgMod.Pool;
  const checkPool = new Pool({ connectionString: DB_URL, max: 1 });
  try {
    await assertConnectedDatabaseIsTest(checkPool);
  } finally {
    await checkPool.end();
  }

  const sharedChecks = await verifySharedRedisRateLimitAndLease();

  // Server A runs the simulator; Server B receives committed balls ONLY via Redis Pub/Sub!
  const testPrefix = `krikbuzz:test:${Date.now()}:`;
  const procA = spawnBackend(PORT_A, true, testPrefix);
  const procB = spawnBackend(PORT_B, false, testPrefix);
  procA.stderr.on('data', (d) => process.stderr.write(`[procA] ${d}`));
  procB.stderr.on('data', (d) => process.stderr.write(`[procB] ${d}`));

  try {
    await Promise.all([waitForHealth(PORT_A), waitForHealth(PORT_B)]);

    const scRes = await fetch(`http://127.0.0.1:${PORT_A}/api/matches/demo/scorecard`);
    const sc = await scRes.json();
    const startSeq = sc.lastSeq;

    const allClients = [];

    const openClient = (port, idx) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${startSeq}`);
        const seqs = [];
        const timer = setTimeout(() => reject(new Error(`WS open timeout #${idx}`)), 10_000);
        ws.on('open', () => {
          clearTimeout(timer);
          resolve({ ws, seqs, port });
        });
        ws.on('message', (data) => {
          try {
            const msg = JSON.parse(String(data));
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
              seqs.push(msg.seq);
            }
          } catch {
            // ignore
          }
        });
        ws.on('error', reject);
      });

    for (let i = 0; i < CLIENTS_PER_SERVER; i++) {
      allClients.push(openClient(PORT_A, `A-${i}`));
      allClients.push(openClient(PORT_B, `B-${i}`));
    }
    const opened = await Promise.all(allClients);

    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const done = opened.every((c) => new Set(c.seqs).size >= TARGET_DELIVERIES);
      if (done) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    let missing = 0;
    let duplicates = 0;
    let outOfOrder = 0;

    const expectedStart = startSeq + 1;
    const expected = [];
    for (let s = expectedStart; s < expectedStart + TARGET_DELIVERIES; s++) expected.push(s);

    for (const c of opened) {
      const filtered = c.seqs.filter(
        (s) => s >= expectedStart && s < expectedStart + TARGET_DELIVERIES,
      );
      const seen = new Set();
      let prev = -1;
      for (const s of filtered) {
        if (seen.has(s)) duplicates += 1;
        seen.add(s);
        if (s < prev) outOfOrder += 1;
        prev = s;
      }
      for (const e of expected) {
        if (!seen.has(e)) missing += 1;
      }
      c.ws.close();
    }

    // Cross-instance reconnect check: client last saw startSeq, reconnects to Server B (non-simulator)
    const reconnectSeqs = await new Promise((resolve, reject) => {
      const seqs = [];
      const ws = new WebSocket(`ws://127.0.0.1:${PORT_B}/ws?matchId=demo&since=${startSeq}`);
      const timer = setTimeout(() => {
        ws.close();
        resolve(seqs);
      }, 4000);
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data));
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          seqs.push(msg.seq);
          if (seqs.length >= TARGET_DELIVERIES) {
            clearTimeout(timer);
            ws.close();
            resolve(seqs);
          }
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const crossInstanceReconnectOk = expected.every((e, i) => reconnectSeqs[i] === e);

    const passed =
      missing === 0 &&
      duplicates === 0 &&
      outOfOrder === 0 &&
      crossInstanceReconnectOk &&
      sharedChecks.sharedRateLimitPassed &&
      sharedChecks.leaderLeaseTakeoverPassed &&
      sharedChecks.distributedAiQuotaPassed &&
      sharedChecks.distributedCloudflareNeuronsPassed;

    console.log(
      JSON.stringify(
        {
          portA: PORT_A,
          portB: PORT_B,
          clientsPerServer: CLIENTS_PER_SERVER,
          totalClients: opened.length,
          expectedRange: `${expected[0]}-${expected[expected.length - 1]}`,
          targetDeliveries: TARGET_DELIVERIES,
          missing,
          duplicates,
          outOfOrder,
          crossInstanceReconnectOk,
          ...sharedChecks,
          passed,
        },
        null,
        2,
      ),
    );

    if (!passed) {
      process.exitCode = 1;
    }
  } finally {
    procA.kill('SIGTERM');
    procB.kill('SIGTERM');
  }
}

await main();
