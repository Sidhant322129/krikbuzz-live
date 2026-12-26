import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
const PORT = 3045;
const TARGET_DELIVERIES = Number(process.env.TARGET_DELIVERIES ?? 120);
const INTERVAL_MS = 2500;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function stats(values) {
  if (values.length === 0) return { avg: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, over3000: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
  return {
    avg: Number((sum / sorted.length).toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    p50: Number(pct(0.5).toFixed(2)),
    p95: Number(pct(0.95).toFixed(2)),
    p99: Number(pct(0.99).toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    over3000: values.filter((v) => v > 3000).length,
  };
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
  throw new Error(`Server on ${port} did not become healthy`);
}

async function main() {
  const pgMod = await import('pg');
  const Pool = pgMod.default?.Pool ?? pgMod.Pool;
  const pool = new Pool({ connectionString: DB_URL, max: 2 });
  const redis = createClient({ url: REDIS_URL });
  await redis.connect();
  const keyPrefix = `krikbuzz:test:cadence:${Date.now()}:`;

  let proc;
  let ws;
  try {
    await assertConnectedDatabaseIsTest(pool);
    proc = spawn(process.execPath, ['backend/dist/server.js'], {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(PORT),
        HOST: '127.0.0.1',
        DATABASE_URL: DB_URL,
        SUPABASE_CA_CERT_PATH: '',
        REDIS_URL,
        REDIS_KEY_PREFIX: keyPrefix,
        JWT_SECRET: 'local-cadence-benchmark-secret-0123456789abcdef',
        AI_ENABLED: 'false',
        SIMULATOR_ENABLED: 'true',
        SIMULATOR_INTERVAL_MS: String(INTERVAL_MS),
        LOG_LEVEL: 'error',
        NO_PROXY: '127.0.0.1,localhost',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stderr.on('data', (d) => process.stderr.write(`[sim] ${d}`));

    await waitForHealth(PORT);
    const sc = await (await fetch(`http://127.0.0.1:${PORT}/api/matches/demo/scorecard`)).json();
    const startSeq = sc.lastSeq;

    const events = [];
    ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?matchId=demo&since=${startSeq}`);
    await new Promise((res, rej) => {
      ws.on('open', res);
      ws.on('error', rej);
    });
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'ball' && typeof msg.seq === 'number' && msg.seq > startSeq) {
        events.push({
          seq: msg.seq,
          recvMs: performance.now(),
          committedAtMs: msg.committedAt ? Date.parse(msg.committedAt) : Date.now(),
        });
      }
    });

    const maxWaitMs = TARGET_DELIVERIES * INTERVAL_MS + 45_000;
    const deadline = Date.now() + maxWaitMs;
    while (events.length < TARGET_DELIVERIES && Date.now() < deadline) {
      await sleep(500);
    }

    assert.ok(
      events.length >= TARGET_DELIVERIES,
      `Expected ${TARGET_DELIVERIES} deliveries, received ${events.length}`,
    );

    const status = await (await fetch(`http://127.0.0.1:${PORT}/api/health/status`)).json();
    const slice = events.slice(0, TARGET_DELIVERIES);
    const recvGaps = [];
    const committedGaps = [];
    let dupOrOutOfOrder = 0;
    const seen = new Set();
    let prevSeq = startSeq;
    for (let i = 0; i < slice.length; i++) {
      const e = slice[i];
      if (seen.has(e.seq) || e.seq !== prevSeq + 1) dupOrOutOfOrder += 1;
      seen.add(e.seq);
      prevSeq = e.seq;
      if (i > 0) {
        recvGaps.push(e.recvMs - slice[i - 1].recvMs);
        committedGaps.push(e.committedAtMs - slice[i - 1].committedAtMs);
      }
    }

    const dbRes = await pool.query(
      `SELECT b.seq, b.bowled_at, c.ball_id AS comm_ball_id
       FROM balls b
       LEFT JOIN ball_commentary c ON c.ball_id = b.id
       WHERE b.match_id = 'demo' AND b.seq > $1 AND b.seq <= $2
       ORDER BY b.seq ASC`,
      [startSeq, slice[slice.length - 1].seq],
    );
    const dbGaps = [];
    let missingCommentary = 0;
    for (let i = 0; i < dbRes.rows.length; i++) {
      if (!dbRes.rows[i].comm_ball_id) missingCommentary += 1;
      if (i > 0) {
        dbGaps.push(
          new Date(dbRes.rows[i].bowled_at).getTime() -
            new Date(dbRes.rows[i - 1].bowled_at).getTime(),
        );
      }
    }

    console.log(
      JSON.stringify(
        {
          deliveriesMeasured: slice.length,
          seqRange: `${slice[0].seq}-${slice[slice.length - 1].seq}`,
          intervalMs: INTERVAL_MS,
          dupOrOutOfOrder,
          missingCommentary,
          recvGapStatsMs: stats(recvGaps),
          committedGapStatsMs: stats(committedGaps),
          dbBowledAtGapStatsMs: stats(dbGaps),
          simulatorStatus: {
            totalTicks: status.simulator.totalTicks,
            totalCommitted: status.simulator.totalCommitted,
            notDueRetries: status.simulator.notDueRetries,
            gapsOverThreshold: status.simulator.gapsOverThreshold,
            maxObservedGapMs: status.simulator.maxObservedGapMs,
            lastLeaseWaitMs: status.simulator.lastLeaseWaitMs,
            maxLeaseWaitMs: status.simulator.maxLeaseWaitMs,
            lastDbMs: status.simulator.lastDbMs,
            maxDbMs: status.simulator.maxDbMs,
            lastTickDurationMs: status.simulator.lastTickDurationMs,
            p95TickDurationMs: status.simulator.p95TickDurationMs,
            maxTickDurationMs: status.simulator.maxTickDurationMs,
            lastWakeLagMs: status.simulator.lastWakeLagMs,
            maxWakeLagMs: status.simulator.maxWakeLagMs,
          },
        },
        null,
        2,
      ),
    );

    if (dupOrOutOfOrder > 0 || missingCommentary > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (ws) ws.close();
    if (proc) proc.kill('SIGTERM');
    await redis.del(`${keyPrefix}simulator:leader:demo`).catch(() => undefined);
    await redis.quit().catch(() => undefined);
    await pool.end();
  }
}

await main();
