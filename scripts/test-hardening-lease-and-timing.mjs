import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { createClient } from 'redis';
import WebSocket from 'ws';
import { assertConnectedDatabaseIsTest, assertSafeLocalTestDbUrl } from './assert-test-db.mjs';

const DB_URL = assertSafeLocalTestDbUrl(
  process.env.TEST_DATABASE_URL ||
    'postgresql://krikbuzz_test:krikbuzz_local_test_pw_only@127.0.0.1:55432/krikbuzz_test',
  'TEST_DATABASE_URL',
);
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const parsedRedis = new URL(REDIS_URL);
if (
  parsedRedis.protocol !== 'redis:' ||
  !['127.0.0.1', 'localhost', '::1'].includes(parsedRedis.hostname)
) {
  throw new Error(
    `SAFETY GUARD ABORT: REDIS_URL must be plain redis:// on loopback (got ${parsedRedis.protocol}//${parsedRedis.hostname})`,
  );
}
const PORT_A = 3041;
const PORT_B = 3042;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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
    await sleep(200);
  }
  throw new Error(`Server on port ${port} did not become healthy`);
}

function spawnSimulatorServer(port, keyPrefix) {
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
      JWT_SECRET: 'local-hardening-lease-test-secret-0123456789abcdef',
      AI_ENABLED: 'false',
      SIMULATOR_ENABLED: 'true',
      SIMULATOR_INTERVAL_MS: '600',
      LOG_LEVEL: 'error',
      NO_PROXY: '127.0.0.1,localhost',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function createTcpProxy(targetHost, targetPort) {
  const sockets = new Set();
  let accepting = true;
  const server = net.createServer((clientSock) => {
    if (!accepting) {
      clientSock.destroy();
      return;
    }
    const upstream = net.connect(targetPort, targetHost);
    upstream.setTimeout(5000, () => upstream.destroy(new Error('proxy upstream connect timeout')));
    sockets.add(clientSock);
    sockets.add(upstream);
    clientSock.pipe(upstream);
    upstream.pipe(clientSock);
    const cleanup = () => {
      sockets.delete(clientSock);
      sockets.delete(upstream);
      clientSock.destroy();
      upstream.destroy();
    };
    clientSock.on('error', cleanup);
    upstream.on('error', cleanup);
    clientSock.on('close', cleanup);
    upstream.on('close', cleanup);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `redis://127.0.0.1:${port}`,
    dropAll() {
      accepting = false;
      for (const s of sockets) s.destroy();
      sockets.clear();
    },
    resume() {
      accepting = true;
    },
    close() {
      accepting = false;
      for (const s of sockets) s.destroy();
      sockets.clear();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

async function testAutoRenewExpiryDisconnectAndShutdown(redis) {
  const { createRedisSimulatorLease } = await import('../backend/dist/services/simulator-lease.js');
  const { createLogger } = await import('../backend/dist/utils/logger.js');
  const logger = createLogger('silent');
  const prefix = `krikbuzz:test:autorenew:${Date.now()}:`;
  const matchId = 'renew-check';
  const key = `${prefix}simulator:leader:${matchId}`;

  // 1. Automatic renewal survives multiple TTL periods (ttlMs=2000, wait=5600ms = 2.8x TTL)
  const leaseA = await createRedisSimulatorLease({
    redisUrl: REDIS_URL,
    matchId,
    ownerId: 'owner-a',
    ttlMs: 2000,
    autoRenew: true,
    keyPrefix: prefix,
    logger,
  });
  assert.equal(await leaseA.tryAcquire(), true, 'owner-a should acquire lease');
  await sleep(5600);
  const ownerAfterMultipleTtls = await redis.get(key);
  const pttlAfterMultipleTtls = await redis.pTTL(key);
  assert.equal(ownerAfterMultipleTtls, 'owner-a', 'lease must stay owned past 2.8x TTL');
  assert.ok(pttlAfterMultipleTtls > 0, 'lease TTL must remain positive');
  assert.equal(leaseA.isLeader, true, 'isLeader must remain true');

  // 2. No stale leadership if key expires/is replaced by another owner
  await redis.set(key, 'intruder-owner', { PX: 5000 });
  await sleep(1600); // wait past renewEveryMs (1000ms floor for ttlMs=2000)
  assert.equal(leaseA.isLeader, false, 'owner-a must drop stale leadership after losing key');
  assert.equal(await redis.get(key), 'intruder-owner', 'owner-a must not overwrite intruder');

  // 3. Clean shutdown stops renewal timer (no re-acquisition or refresh after close)
  await redis.del(key);
  assert.equal(await leaseA.tryAcquire(), true);
  await leaseA.close();
  assert.equal(leaseA.isLeader, false);
  await sleep(1300);
  assert.equal(await redis.get(key), null, 'closed lease timer must not recreate key');

  // 4. Safe handling of Redis disconnection and recovery via local TCP proxy (uses validated host/port)
  const redisPort = Number(parsedRedis.port || 6379);
  const proxy = await createTcpProxy(parsedRedis.hostname, redisPort);
  const proxiedPrefix = `krikbuzz:test:proxy:${Date.now()}:`;
  const proxiedKey = `${proxiedPrefix}simulator:leader:drop-check`;
  const leaseP = await createRedisSimulatorLease({
    redisUrl: proxy.url,
    matchId: 'drop-check',
    ownerId: 'owner-p',
    ttlMs: 2000,
    autoRenew: true,
    keyPrefix: proxiedPrefix,
    logger,
  });
  try {
    assert.equal(await leaseP.tryAcquire(), true, 'proxied lease acquires');
    proxy.dropAll();
    await sleep(1400); // allow disconnect error + failed renew tick
    assert.equal(leaseP.isLeader, false, 'disconnected lease must clear isLeader');

    proxy.resume();
    // Wait for node-redis automatic reconnect ('ready')
    let recovered = false;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        await redis.del(proxiedKey);
        if (await leaseP.tryAcquire()) {
          if ((await redis.get(proxiedKey)) === 'owner-p') {
            recovered = true;
            break;
          }
        }
      } catch {
        // retry
      }
      await sleep(300);
    }
    assert.equal(recovered, true, 'lease must recover cleanly after Redis reconnects');
  } finally {
    await leaseP.close();
    await redis.del(proxiedKey);
    await proxy.close();
  }

  return {
    autoRenewSurvivedMultipleTtls: true,
    ownerAfterMultipleTtls,
    pttlAfterMultipleTtls,
    staleLeadershipCleared: true,
    cleanTimerShutdown: true,
    redisDisconnectAndRecoveryPassed: true,
  };
}

async function testAtomicCteAndRollback(pool) {
  const { withTransaction } = await import('../backend/dist/db/transaction.js');
  const matchRow = await pool.query(
    `SELECT id, last_seq, current_cycle_id FROM matches WHERE id = 'demo'`,
  );
  assert.ok(matchRow.rows[0], 'demo match must exist');
  const cycleId = matchRow.rows[0].current_cycle_id;
  const innRow = await pool.query(
    `SELECT id FROM innings WHERE match_cycle_id = $1 ORDER BY innings_number DESC LIMIT 1`,
    [cycleId],
  );
  const inningsId = innRow.rows[0].id;
  const pRow = await pool.query(`SELECT id FROM players LIMIT 3`);
  const strikerId = pRow.rows[0].id;
  const nonStrikerId = pRow.rows[1].id;
  const bowlerId = pRow.rows[2].id;
  const testSeq = Number(matchRow.rows[0].last_seq) + 9999;

  // Verify rollback: execute exact CTE then force error before commit
  let rolledBack = false;
  try {
    await withTransaction(pool, async (client) => {
      await client.query(
        `WITH inserted_ball AS (
           INSERT INTO balls (
             match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
             legal_ball_count, striker_id, non_striker_id, bowler_id,
             batter_runs, extra_runs, extra_type, total_runs,
             is_wicket, wicket_type, dismissed_player_id, is_legal_delivery,
             secondary_extra_type, secondary_extra_runs, completed_runs,
             boundary_type, batters_crossed, free_hit_delivery, next_batter_id
           ) VALUES (
             'demo', $1, $2, $3, 19, 99,
             1, $4, $5, $6,
             0, 0, 'none', 0,
             false, null, null, true,
             'none', 0, null,
             'none', false, false, null
           )
           RETURNING id
         )
         INSERT INTO ball_commentary (ball_id, status, source)
         SELECT id, 'pending', 'none' FROM inserted_ball
         ON CONFLICT (ball_id) DO NOTHING`,
        [cycleId, inningsId, testSeq, strikerId, nonStrikerId, bowlerId],
      );
      throw new Error('simulated_post_cte_failure');
    });
  } catch (err) {
    console.error('CTE test caught:', err instanceof Error ? err.message : err);
    rolledBack = err instanceof Error && err.message === 'simulated_post_cte_failure';
  }
  assert.equal(rolledBack, true, 'transaction must throw and roll back');
  const checkBall = await pool.query(`SELECT id FROM balls WHERE match_id = 'demo' AND seq = $1`, [
    testSeq,
  ]);
  assert.equal(checkBall.rows.length, 0, 'rolled-back ball must not persist');
  const orphanComm = await pool.query(
    `SELECT c.ball_id FROM ball_commentary c LEFT JOIN balls b ON b.id = c.ball_id WHERE b.id IS NULL`,
  );
  assert.equal(orphanComm.rows.length, 0, 'no orphaned ball_commentary row allowed');

  // Verify FK failure inside CTE itself rolls back both tables cleanly
  let fkFailed = false;
  try {
    await withTransaction(pool, async (client) => {
      await client.query(
        `WITH inserted_ball AS (
           INSERT INTO balls (
             match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
             legal_ball_count, striker_id, non_striker_id, bowler_id,
             batter_runs, extra_runs, extra_type, total_runs,
             is_wicket, is_legal_delivery, secondary_extra_type, secondary_extra_runs,
             boundary_type, batters_crossed, free_hit_delivery
           ) VALUES (
             'demo', $1, $2, $3, 19, 98,
             1, $4, $5, 'nonexistent-bowler-id',
             0, 0, 'none', 0,
             false, true, 'none', 0,
             'none', false, false
           )
           RETURNING id
         )
         INSERT INTO ball_commentary (ball_id, status, source)
         SELECT id, 'pending', 'none' FROM inserted_ball
         ON CONFLICT (ball_id) DO NOTHING`,
        [cycleId, inningsId, testSeq + 1, strikerId, nonStrikerId],
      );
    });
  } catch {
    fkFailed = true;
  }
  assert.equal(fkFailed, true, 'invalid bowler FK inside CTE must fail');
  const checkFkBall = await pool.query(
    `SELECT id FROM balls WHERE match_id = 'demo' AND seq = $1`,
    [testSeq + 1],
  );
  assert.equal(checkFkBall.rows.length, 0, 'failed CTE must not leave a ball row');

  return { atomicRollbackPassed: true, orphanCommentaryRows: 0, cteFkRollbackPassed: true };
}

async function testDualSimultaneousSimulatorsAndTakeover(pool, redis) {
  const prefix = `krikbuzz:test:dualsim:${Date.now()}:`;
  const leaderKey = `${prefix}simulator:leader:demo`;
  const procA = spawnSimulatorServer(PORT_A, prefix);
  const procB = spawnSimulatorServer(PORT_B, prefix);
  const wsSeqs = [];
  let ws;
  let activeLeaderBeforeKill = null;
  let procKilled = false;

  try {
    await Promise.all([waitForHealth(PORT_A), waitForHealth(PORT_B)]);
    const startScore = await (
      await fetch(`http://127.0.0.1:${PORT_A}/api/matches/demo/scorecard`)
    ).json();
    const startSeq = startScore.lastSeq;

    ws = new WebSocket(`ws://127.0.0.1:${PORT_B}/ws?matchId=demo&since=${startSeq}`);
    await new Promise((res, rej) => {
      ws.on('open', res);
      ws.on('error', rej);
    });
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.type === 'ball' && typeof m.seq === 'number') wsSeqs.push(m.seq);
    });

    // Observe 5s of normal dual-enabled operation (~8 deliveries at 600ms)
    const leadersSeen = new Set();
    for (let i = 0; i < 10; i++) {
      const owner = await redis.get(leaderKey);
      if (owner) leadersSeen.add(owner);
      await sleep(500);
    }
    assert.equal(
      leadersSeen.size,
      1,
      `Expected 1 leader during normal op, saw ${leadersSeen.size}`,
    );
    activeLeaderBeforeKill = [...leadersSeen][0];

    const [stA, stB] = await Promise.all([
      (await fetch(`http://127.0.0.1:${PORT_A}/api/health/status`)).json(),
      (await fetch(`http://127.0.0.1:${PORT_B}/api/health/status`)).json(),
    ]);
    const committedA = stA.simulator.totalCommitted;
    const committedB = stB.simulator.totalCommitted;
    assert.ok(
      (committedA > 0 && committedB === 0) || (committedB > 0 && committedA === 0),
      `Exactly one simulator should commit during normal op (A=${committedA}, B=${committedB})`,
    );

    const leaderProc = committedA > 0 ? procA : procB;
    const standbyPort = committedA > 0 ? PORT_B : PORT_A;
    const standbyBeforeTakeover = committedA > 0 ? committedB : committedA;
    const seqBeforeKill = Math.max(
      stA.simulator.lastCommittedSeq ?? 0,
      stB.simulator.lastCommittedSeq ?? 0,
    );

    // Hard-kill leader (no graceful release() — tests real crash TTL expiry + takeover!)
    leaderProc.kill('SIGKILL');
    procKilled = true;

    // Wait up to 13s for 8s TTL expiry + standby acquisition + >= 3 new deliveries
    let takeoverCommitted = 0;
    let newLeader = null;
    const deadline = Date.now() + 14_000;
    while (Date.now() < deadline) {
      await sleep(500);
      const owner = await redis.get(leaderKey);
      if (owner && owner !== activeLeaderBeforeKill) newLeader = owner;
      const stStandby = await (
        await fetch(`http://127.0.0.1:${standbyPort}/api/health/status`)
      ).json();
      takeoverCommitted = stStandby.simulator.totalCommitted;
      if (newLeader && takeoverCommitted >= standbyBeforeTakeover + 3) break;
    }

    assert.ok(
      newLeader && newLeader !== activeLeaderBeforeKill,
      'standby must take over leadership after crashed leader TTL expires',
    );
    assert.ok(
      takeoverCommitted >= standbyBeforeTakeover + 3,
      `standby must commit new deliveries after takeover (got ${takeoverCommitted})`,
    );

    // Verify DB contiguity and atomic ball_commentary rows across [startSeq+1 .. endSeq]
    const dbRes = await pool.query(
      `SELECT b.seq, c.ball_id AS comm_ball_id
       FROM balls b
       LEFT JOIN ball_commentary c ON c.ball_id = b.id
       WHERE b.match_id = 'demo' AND b.seq > $1
       ORDER BY b.seq ASC`,
      [startSeq],
    );
    assert.ok(dbRes.rows.length >= 6, 'expected multiple committed deliveries');
    let prevSeq = startSeq;
    let missingComm = 0;
    let dupOrGap = 0;
    for (const row of dbRes.rows) {
      const s = Number(row.seq);
      if (s !== prevSeq + 1) dupOrGap += 1;
      prevSeq = s;
      if (!row.comm_ball_id) missingComm += 1;
    }
    assert.equal(dupOrGap, 0, 'DB sequence must be strictly contiguous with zero dups/gaps');
    assert.equal(missingComm, 0, 'every ball must have an atomic ball_commentary row');

    // Check WS stream ordering / duplicates
    let wsDupOrOutOfOrder = 0;
    const seenWs = new Set();
    let lastWs = -1;
    for (const s of wsSeqs) {
      if (seenWs.has(s) || s < lastWs) wsDupOrOutOfOrder += 1;
      seenWs.add(s);
      lastWs = s;
    }
    assert.equal(wsDupOrOutOfOrder, 0, 'WS stream must have zero duplicates or out-of-order seqs');

    return {
      singleLeaderDuringNormalOp: true,
      committedBeforeKill: { A: committedA, B: committedB },
      seqBeforeKill,
      finalSeq: prevSeq,
      totalDbBallsChecked: dbRes.rows.length,
      dupOrGap,
      missingCommentaryRows: missingComm,
      wsReceived: wsSeqs.length,
      wsDupOrOutOfOrder,
      crashTakeoverCompleted: true,
    };
  } finally {
    if (ws) ws.close();
    if (!procKilled) procA.kill('SIGTERM');
    else procA.kill('SIGTERM');
    procB.kill('SIGTERM');
    await redis.del(leaderKey);
  }
}

async function main() {
  const pgMod = await import('pg');
  const Pool = pgMod.default?.Pool ?? pgMod.Pool;
  const pool = new Pool({ connectionString: DB_URL, max: 3 });
  const redis = createClient({
    url: REDIS_URL,
    socket: { connectTimeout: 5000 },
  });
  await redis.connect();
  try {
    await assertConnectedDatabaseIsTest(pool);
    const autoRenewChecks = await testAutoRenewExpiryDisconnectAndShutdown(redis);
    const cteChecks = await testAtomicCteAndRollback(pool);
    const dualSimChecks = await testDualSimultaneousSimulatorsAndTakeover(pool, redis);
    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          autoRenewChecks,
          cteChecks,
          dualSimChecks,
        },
        null,
        2,
      ),
    );
  } finally {
    await redis.quit().catch(() => undefined);
    await pool.end();
  }
}

await main();
