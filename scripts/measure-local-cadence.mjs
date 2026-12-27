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
const INTERVAL_MS = Number(process.env.SIMULATOR_INTERVAL_MS ?? 2500);
const FINAL_DRAIN_TIMEOUT_MS = Number(process.env.FINAL_DRAIN_TIMEOUT_MS ?? 45_000);
const FAIL_ON_OVER_3000 = process.env.FAIL_ON_OVER_3000 !== 'false';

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
    const inningsSeen = new Set();
    const cyclesSeen = new Set();
    const inningsTransitions = [];
    const cycleRollovers = [];
    let lastCycleId = sc.cycleId ?? null;
    let lastInningsNum = sc.inningsNumber ?? null;
    if (lastCycleId) cyclesSeen.add(lastCycleId);
    if (lastInningsNum !== null) inningsSeen.add(`${lastCycleId}:${lastInningsNum}`);
    const startMemRes = process.memoryUsage();
    const serverStartRssMb = proc.pid ? null : null;

    ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?matchId=demo&since=${startSeq}`);
    await new Promise((res, rej) => {
      ws.on('open', res);
      ws.on('error', rej);
    });
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'ball' && typeof msg.seq === 'number' && msg.seq > startSeq) {
        if (msg.cycleId && lastCycleId && msg.cycleId !== lastCycleId) {
          cycleRollovers.push({ seq: msg.seq, from: lastCycleId, to: msg.cycleId });
        }
        if (
          typeof msg.inningsNumber === 'number' &&
          lastInningsNum !== null &&
          (msg.inningsNumber !== lastInningsNum || msg.cycleId !== lastCycleId)
        ) {
          inningsTransitions.push({
            seq: msg.seq,
            fromCycle: lastCycleId,
            toCycle: msg.cycleId ?? null,
            fromInnings: lastInningsNum,
            toInnings: msg.inningsNumber,
          });
        }
        if (msg.cycleId) {
          lastCycleId = msg.cycleId;
          cyclesSeen.add(msg.cycleId);
        }
        if (typeof msg.inningsNumber === 'number') {
          lastInningsNum = msg.inningsNumber;
          inningsSeen.add(`${msg.cycleId ?? ''}:${msg.inningsNumber}`);
        }
        events.push({
          seq: msg.seq,
          recvMs: performance.now(),
          committedAtMs: msg.committedAt ? Date.parse(msg.committedAt) : Date.now(),
        });
      }
    });

    const maxWaitMs = TARGET_DELIVERIES * INTERVAL_MS + 90_000;
    const deadline = Date.now() + maxWaitMs;
    const startWallMs = Date.now();
    while (events.length < TARGET_DELIVERIES && Date.now() < deadline) {
      await sleep(500);
    }
    const elapsedWallMs = Date.now() - startWallMs;

    assert.ok(
      events.length >= TARGET_DELIVERIES,
      `Expected ${TARGET_DELIVERIES} deliveries, received ${events.length}`,
    );

    const status = await (await fetch(`http://127.0.0.1:${PORT}/api/health/status`)).json();
    const endMemRes = process.memoryUsage();
    void serverStartRssMb;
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

    const endSeq = slice[slice.length - 1].seq;
    const queryWindowCommentary = async () => {
      const res = await pool.query(
        `SELECT b.seq, b.bowled_at, c.ball_id AS comm_ball_id, c.status AS comm_status,
                c.source AS comm_source, c.commentary_text AS comm_text
         FROM balls b
         LEFT JOIN ball_commentary c ON c.ball_id = b.id
         WHERE b.match_id = 'demo' AND b.seq > $1 AND b.seq <= $2
         ORDER BY b.seq ASC`,
        [startSeq, endSeq],
      );
      const counts = {
        totalRows: res.rows.length,
        missingRows: 0,
        pending: 0,
        failed: 0,
        blank: 0,
        fallback: 0,
        generated: 0,
        other: 0,
      };
      const gaps = [];
      for (let i = 0; i < res.rows.length; i++) {
        const r = res.rows[i];
        if (!r.comm_ball_id) counts.missingRows += 1;
        else if (r.comm_status === 'pending') counts.pending += 1;
        else if (r.comm_status === 'failed') counts.failed += 1;
        else if (!r.comm_text || String(r.comm_text).trim().length === 0) counts.blank += 1;
        else if (r.comm_status === 'fallback') counts.fallback += 1;
        else if (r.comm_status === 'generated') counts.generated += 1;
        else counts.other += 1;
        if (i > 0) {
          gaps.push(
            new Date(r.bowled_at).getTime() - new Date(res.rows[i - 1].bowled_at).getTime(),
          );
        }
      }
      return { counts, dbGaps: gaps };
    };

    // Snapshot timing + commentary immediately after collecting ball #TARGET_DELIVERIES.
    const initialSnap = await queryWindowCommentary();
    const dbGaps = initialSnap.dbGaps;
    const missingDeliveries = Math.max(0, slice.length - initialSnap.counts.totalRows);

    // Bounded final drain strictly over [startSeq + 1 .. endSeq] while worker finishes pending rows.
    const drainStartMs = Date.now();
    let finalSnap = initialSnap;
    const drainDeadline = drainStartMs + FINAL_DRAIN_TIMEOUT_MS;
    while (finalSnap.counts.pending > 0 && Date.now() < drainDeadline) {
      await sleep(500);
      finalSnap = await queryWindowCommentary();
    }
    const finalDrainDurationMs = Date.now() - drainStartMs;

    const expectedSpanMs = (slice.length - 1) * INTERVAL_MS;
    const actualSpanMs = slice[slice.length - 1].recvMs - slice[0].recvMs;
    const cumulativeDriftMs = Number((actualSpanMs - expectedSpanMs).toFixed(2));
    const recvStats = stats(recvGaps);
    const committedStats = stats(committedGaps);
    const dbStats = stats(dbGaps);
    const timingViolations =
      FAIL_ON_OVER_3000 && INTERVAL_MS <= 2500
        ? recvStats.over3000 + committedStats.over3000 + dbStats.over3000
        : 0;

    console.log(
      JSON.stringify(
        {
          runMode: INTERVAL_MS === 2500 ? 'real-time' : 'accelerated',
          deliveriesMeasured: slice.length,
          seqRange: `${slice[0].seq}-${endSeq}`,
          intervalMs: INTERVAL_MS,
          elapsedWallSec: Number((elapsedWallMs / 1000).toFixed(2)),
          cumulativeDriftMs,
          missingDeliveries,
          dupOrOutOfOrder,
          initialCommentarySnapshot: initialSnap.counts,
          finalDrainCommentarySnapshot: finalSnap.counts,
          finalDrainDurationMs,
          finalDrainTimeoutMs: FINAL_DRAIN_TIMEOUT_MS,
          distinctCycles: cyclesSeen.size,
          cycleRollovers,
          distinctInnings: inningsSeen.size,
          inningsTransitions,
          harnessMemoryMb: {
            rssStart: Number((startMemRes.rss / 1_048_576).toFixed(2)),
            rssEnd: Number((endMemRes.rss / 1_048_576).toFixed(2)),
            heapStart: Number((startMemRes.heapUsed / 1_048_576).toFixed(2)),
            heapEnd: Number((endMemRes.heapUsed / 1_048_576).toFixed(2)),
          },
          serverMemoryMeasured: false,
          recvGapStatsMs: recvStats,
          committedGapStatsMs: committedStats,
          dbBowledAtGapStatsMs: dbStats,
          timingViolations,
          simulatorStatus: {
            totalTicks: status.simulator.totalTicks,
            totalCommitted: status.simulator.totalCommitted,
            notDueRetries: status.simulator.notDueRetries,
            gapsOverThreshold: status.simulator.gapsOverThreshold,
            activeGapsOverThreshold: status.simulator.activeGapsOverThreshold,
            downtimeGaps: status.simulator.downtimeGaps,
            maxObservedGapMs: status.simulator.maxObservedGapMs,
            maxActiveGapMs: status.simulator.maxActiveGapMs,
            lastLeaseWaitMs: status.simulator.lastLeaseWaitMs,
            maxLeaseWaitMs: status.simulator.maxLeaseWaitMs,
            lastDbMs: status.simulator.lastDbMs,
            p50DbMs: status.simulator.p50DbMs,
            p95DbMs: status.simulator.p95DbMs,
            p99DbMs: status.simulator.p99DbMs,
            maxDbMs: status.simulator.maxDbMs,
            lastTickDurationMs: status.simulator.lastTickDurationMs,
            p50TickDurationMs: status.simulator.p50TickDurationMs,
            p95TickDurationMs: status.simulator.p95TickDurationMs,
            p99TickDurationMs: status.simulator.p99TickDurationMs,
            maxTickDurationMs: status.simulator.maxTickDurationMs,
            lastWakeLagMs: status.simulator.lastWakeLagMs,
            p50SchedulingDelayMs: status.simulator.p50SchedulingDelayMs,
            p95SchedulingDelayMs: status.simulator.p95SchedulingDelayMs,
            p99SchedulingDelayMs: status.simulator.p99SchedulingDelayMs,
            maxSchedulingDelayMs: status.simulator.maxSchedulingDelayMs,
            maxWakeLagMs: status.simulator.maxWakeLagMs,
          },
        },
        null,
        2,
      ),
    );

    if (
      missingDeliveries > 0 ||
      dupOrOutOfOrder > 0 ||
      finalSnap.counts.missingRows > 0 ||
      finalSnap.counts.pending > 0 ||
      finalSnap.counts.failed > 0 ||
      finalSnap.counts.blank > 0 ||
      finalSnap.counts.other > 0 ||
      timingViolations > 0
    ) {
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
