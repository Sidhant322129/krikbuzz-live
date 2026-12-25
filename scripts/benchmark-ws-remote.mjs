import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

/**
 * Synchronized 50-client × 30-delivery WebSocket benchmark with clock-offset bounds.
 *
 * Usage (public or local target):
 *   $env:WS_URL="wss://<domain>/ws?matchId=demo"
 *   $env:HTTP_ORIGIN="https://<domain>"
 *   node scripts/benchmark-ws-remote.mjs
 *
 * Self-test proving a synthetic 2-second delay fails and uncertain clock bounds are UNVERIFIED:
 *   node scripts/benchmark-ws-remote.mjs --self-test
 *
 * Separate 12-second disconnect replay vs REST verification:
 *   $env:WS_URL="ws://127.0.0.1:3029/ws?matchId=demo"
 *   node scripts/benchmark-ws-remote.mjs --reconnect-check
 */

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx] ?? 0;
}

/**
 * Evaluates a completed 50×30 receipt table with clock-offset bounds.
 * - Requires exact expected count (clients * deliveries)
 * - Zero duplicates, out-of-order frames, internal gaps, or cross-client range mismatches
 * - Every live delivery upper bound (rawLatencyMs + uncertaintyMs) < 1000ms
 * - Zero simulator intervals > 3000ms
 * - If clock offset uncertainty causes upperBound to cross 1000ms while rawLatency < 1000ms,
 *   marks latencyStatus = "UNVERIFIED" instead of falsely reporting PASS.
 */
export function evaluateBenchmarkReceipts({
  clients,
  deliveriesTarget,
  expectedRange,
  liveByClient,
  duplicates,
  outOfOrder,
  internalGaps,
  rangeMismatches,
  intervals,
  latenciesMs,
  uncertaintyMs,
  maxLatencyThresholdMs = 1000,
  maxIntervalThresholdMs = 3000,
}) {
  const expected = clients * deliveriesTarget;
  const actual = liveByClient.reduce(
    (sum, arr) => sum + arr.filter((seq) => expectedRange.has(seq)).length,
    0,
  );
  const sortedIntervals = [...intervals].sort((a, b) => a - b);
  const intervalsOver3000Ms = intervals.filter((x) => x > maxIntervalThresholdMs).length;

  const continuityPassed =
    actual === expected &&
    duplicates === 0 &&
    outOfOrder === 0 &&
    internalGaps === 0 &&
    rangeMismatches === 0;

  let latencyStatus = 'UNVERIFIED';
  let latencyMetrics = null;

  if (latenciesMs.length > 0 && Number.isFinite(uncertaintyMs)) {
    const sortedLat = [...latenciesMs].sort((a, b) => a - b);
    const maxRaw = sortedLat[sortedLat.length - 1] ?? 0;
    const upperBoundMax = maxRaw + uncertaintyMs;
    const over1000Ms = sortedLat.filter((ms) => ms + uncertaintyMs >= maxLatencyThresholdMs).length;
    const rawOver1000Ms = sortedLat.filter((ms) => ms >= maxLatencyThresholdMs).length;

    if (rawOver1000Ms > 0) {
      latencyStatus = 'FAIL';
    } else if (upperBoundMax >= maxLatencyThresholdMs) {
      latencyStatus = 'UNVERIFIED';
    } else {
      latencyStatus = 'PASS';
    }

    latencyMetrics = {
      samples: latenciesMs.length,
      p50Ms: Number(percentile(sortedLat, 50).toFixed(2)),
      p95Ms: Number(percentile(sortedLat, 95).toFixed(2)),
      p99Ms: Number(percentile(sortedLat, 99).toFixed(2)),
      maxRawMs: Number(maxRaw.toFixed(2)),
      uncertaintyMs: Number(uncertaintyMs.toFixed(2)),
      upperBoundMaxMs: Number(upperBoundMax.toFixed(2)),
      rawOver1000Ms,
      upperBoundOver1000Ms: over1000Ms,
    };
  }

  const cadencePassed = intervalsOver3000Ms === 0;
  const passed = continuityPassed && cadencePassed && latencyStatus === 'PASS';

  return {
    passed,
    continuityPassed,
    cadencePassed,
    latencyStatus,
    expectedLiveMessages: expected,
    actualLiveMessages: actual,
    missingLiveMessages: expected - actual,
    duplicateMessages: duplicates,
    outOfOrderMessages: outOfOrder,
    internalGaps,
    rangeMismatches,
    intervalCount: intervals.length,
    p50IntervalMs: Number(percentile(sortedIntervals, 50).toFixed(1)),
    p95IntervalMs: Number(percentile(sortedIntervals, 95).toFixed(1)),
    p99IntervalMs: Number(percentile(sortedIntervals, 99).toFixed(1)),
    maxIntervalMs: Number((sortedIntervals[sortedIntervals.length - 1] ?? 0).toFixed(1)),
    intervalsOver3000Ms,
    latency: latencyMetrics,
  };
}

/**
 * Probes server clock offset bounds against /api/time (or HTTP Date header fallback).
 * Uses midpoint estimation and half-RTT bound (classic Cristian's algorithm).
 */
async function probeClockOffset(httpOrigin, samples = 5) {
  let best = null;
  let minOffset = Infinity;
  let maxOffset = -Infinity;
  let endpointUsed = null;

  for (let i = 0; i < samples; i++) {
    const t0 = Date.now();
    try {
      const res = await fetch(`${httpOrigin}/api/time`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      const t1 = Date.now();
      if (res.ok) {
        const body = await res.json();
        if (typeof body?.serverTimeMs === 'number' && Number.isFinite(body.serverTimeMs)) {
          const rtt = t1 - t0;
          const offset = body.serverTimeMs - (t0 + rtt / 2);
          const halfRtt = rtt / 2;
          endpointUsed = '/api/time';
          minOffset = Math.min(minOffset, offset - halfRtt);
          maxOffset = Math.max(maxOffset, offset + halfRtt);
          if (!best || rtt < best.rtt) {
            best = { offsetMs: offset, halfRttMs: halfRtt, rtt };
          }
          continue;
        }
      }
    } catch {
      // ignore probe failure
    }
  }

  if (!best) {
    return {
      offsetMs: null,
      uncertaintyMs: Infinity,
      driftMs: null,
      endpoint: null,
      note: 'Server /api/time endpoint unavailable; one-way latency cannot be tightly bounded.',
    };
  }

  const driftMs = Number(Math.max(0, maxOffset - minOffset - 2 * best.halfRttMs).toFixed(2));
  const uncertaintyMs = Number((best.halfRttMs + driftMs / 2).toFixed(2));
  return {
    offsetMs: Number(best.offsetMs.toFixed(2)),
    uncertaintyMs,
    bestRttMs: best.rtt,
    driftMs,
    endpoint: endpointUsed,
  };
}

export function runSelfTest() {
  const expectedRange = new Set([101, 102, 103]);
  const live = [
    [101, 102, 103],
    [101, 102, 103],
  ];

  // Good run: passes
  const good = evaluateBenchmarkReceipts({
    clients: 2,
    deliveriesTarget: 3,
    expectedRange,
    liveByClient: live,
    duplicates: 0,
    outOfOrder: 0,
    internalGaps: 0,
    rangeMismatches: 0,
    intervals: [2500, 2510],
    latenciesMs: [40, 65, 90, 42, 70, 95],
    uncertaintyMs: 25,
  });
  assert.equal(good.passed, true);
  assert.equal(good.latencyStatus, 'PASS');

  // Synthetic 2-second delay MUST fail loudly!
  const delayed = evaluateBenchmarkReceipts({
    clients: 2,
    deliveriesTarget: 3,
    expectedRange,
    liveByClient: live,
    duplicates: 0,
    outOfOrder: 0,
    internalGaps: 0,
    rangeMismatches: 0,
    intervals: [2500, 2500],
    latenciesMs: [2000, 2010, 2020, 2005, 2015, 2025],
    uncertaintyMs: 10,
  });
  assert.equal(delayed.passed, false);
  assert.equal(delayed.latencyStatus, 'FAIL');
  assert.equal(delayed.latency.rawOver1000Ms, 6);

  // Uncertainty crossing 1000ms MUST be marked UNVERIFIED (not PASS)!
  const uncertain = evaluateBenchmarkReceipts({
    clients: 2,
    deliveriesTarget: 3,
    expectedRange,
    liveByClient: live,
    duplicates: 0,
    outOfOrder: 0,
    internalGaps: 0,
    rangeMismatches: 0,
    intervals: [2500, 2500],
    latenciesMs: [400, 410, 420, 405, 415, 425],
    uncertaintyMs: 700,
  });
  assert.equal(uncertain.passed, false);
  assert.equal(uncertain.latencyStatus, 'UNVERIFIED');

  console.log(
    'benchmark-ws-remote self-test passed (2s delay failed; uncertain clock marked UNVERIFIED).',
  );
}

async function runReconnectCheck(wsBaseUrl, httpOrigin, matchId) {
  const sc0 = await (
    await fetch(`${httpOrigin}/api/matches/${encodeURIComponent(matchId)}/scorecard`)
  ).json();
  const disconnectSeq = sc0.lastSeq;
  console.log(`Disconnected at seq #${disconnectSeq}. Waiting 12s...`);
  await new Promise((r) => setTimeout(r, 12_000));

  const restRes = await fetch(
    `${httpOrigin}/api/matches/${encodeURIComponent(matchId)}/balls?since=${disconnectSeq}`,
  );
  const restBody = await restRes.json();
  const restSeqs = (restBody.balls ?? []).map((b) => b.seq);
  const watermark = restSeqs.at(-1) ?? disconnectSeq;

  const wsUrl = new URL(wsBaseUrl);
  wsUrl.searchParams.set('matchId', matchId);
  wsUrl.searchParams.set('since', String(disconnectSeq));

  const received = [];
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl.toString());
    const timer = setTimeout(() => {
      ws.close();
      resolve();
    }, 10_000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        received.push({ seq: msg.seq, replayed: Boolean(msg.replayed) });
        if (received.filter((m) => !m.replayed).length >= 2) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const replayedSeqs = received.filter((r) => r.seq <= watermark).map((r) => r.seq);
  const matchesRest =
    replayedSeqs.length === restSeqs.length && replayedSeqs.every((s, idx) => s === restSeqs[idx]);
  let gaps = 0;
  let dups = 0;
  for (let i = 1; i < received.length; i++) {
    if (received[i].seq === received[i - 1].seq) dups++;
    else if (received[i].seq !== received[i - 1].seq + 1) gaps++;
  }
  const passed =
    matchesRest && gaps === 0 && dups === 0 && received.filter((r) => !r.replayed).length >= 1;

  console.log(
    JSON.stringify(
      {
        scope: 'reconnect-12s-check',
        passed,
        disconnectSeq,
        watermark,
        restCount: restSeqs.length,
        replayedMatchedRest: matchesRest,
        liveFramesReceived: received.filter((r) => !r.replayed).length,
        gaps,
        duplicates: dups,
      },
      null,
      2,
    ),
  );
  if (!passed) process.exit(1);
}

async function runBenchmark() {
  const WS_URL = process.env.WS_URL;
  const CLIENTS = Number(process.env.WS_CLIENTS ?? 50);
  const DELIVERIES = Number(process.env.WS_DELIVERIES ?? 30);
  const TIMEOUT_MS = Number(process.env.WS_TIMEOUT_MS ?? 140_000);
  const releaseSha = process.env.RELEASE_SHA ?? 'unknown';
  const testLocation = process.env.TEST_LOCATION ?? 'local';

  if (!WS_URL) {
    console.error('Set WS_URL (e.g. wss://<domain>/ws?matchId=demo)');
    process.exit(1);
  }

  const parsedWs = new URL(WS_URL);
  const matchId = parsedWs.searchParams.get('matchId') ?? 'demo';
  const httpOrigin =
    process.env.HTTP_ORIGIN ??
    parsedWs.origin.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');

  if (process.argv.includes('--reconnect-check')) {
    await runReconnectCheck(WS_URL, httpOrigin, matchId);
    return;
  }

  const clockBefore = await probeClockOffset(httpOrigin, 5);
  const baselineSc = await (
    await fetch(`${httpOrigin}/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      cache: 'no-store',
    })
  ).json();
  const initialWatermark = Number(baselineSc.lastSeq ?? 0);

  // Open all 50 sockets starting at the initial watermark so none receive stale floods.
  const openUrl = new URL(WS_URL);
  openUrl.searchParams.set('matchId', matchId);
  openUrl.searchParams.set('since', String(initialWatermark));

  const liveByClient = Array.from({ length: CLIENTS }, () => []);
  const receiptsByClient = Array.from({ length: CLIENTS }, () => []);
  const firstSeenAt = new Map();
  let duplicates = 0;
  let outOfOrder = 0;
  let internalGaps = 0;
  let windowReady = false;
  let windowStartSeq = null;
  let expectedRange = new Set();

  const sockets = await Promise.all(
    Array.from(
      { length: CLIENTS },
      (_, idx) =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(openUrl.toString());
          ws.on('message', (raw) => {
            const receivedAtMs = Date.now();
            const receivedPerfMs = performance.now();
            const msg = JSON.parse(raw.toString());
            if (msg.type !== 'ball' || msg.replayed) return;
            if (!windowReady || windowStartSeq === null || msg.seq < windowStartSeq) return;
            if (!expectedRange.has(msg.seq)) return;

            const arr = liveByClient[idx];
            const prev = arr[arr.length - 1];
            if (prev !== undefined) {
              if (msg.seq === prev) duplicates++;
              else if (msg.seq < prev) outOfOrder++;
              else if (msg.seq !== prev + 1) internalGaps++;
            }
            arr.push(msg.seq);

            const serverTsRaw = msg.committedAt ?? msg.bowledAt;
            const serverTsMs = serverTsRaw ? Date.parse(serverTsRaw) : NaN;
            receiptsByClient[idx].push({
              seq: msg.seq,
              receivedAtMs,
              serverTsMs,
              tsField: msg.committedAt ? 'committedAt' : 'bowledAt',
            });

            if (!firstSeenAt.has(msg.seq)) {
              firstSeenAt.set(msg.seq, receivedPerfMs);
            }
          });
          ws.once('open', () => resolve(ws));
          ws.once('error', reject);
        }),
    ),
  );

  // Establish common FUTURE 30-ball window AFTER all 50 clients are open & ready.
  const readySc = await (
    await fetch(`${httpOrigin}/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      cache: 'no-store',
    })
  ).json();
  windowStartSeq = Number(readySc.lastSeq ?? initialWatermark) + 1;
  expectedRange = new Set(Array.from({ length: DELIVERIES }, (_, i) => windowStartSeq + i));
  windowReady = true;

  const startedAt = performance.now();
  while (performance.now() - startedAt < TIMEOUT_MS) {
    const minLive = Math.min(...liveByClient.map((a) => a.length));
    if (minLive >= DELIVERIES) break;
    await new Promise((r) => setTimeout(r, 200));
  }

  for (const ws of sockets) ws.close();

  const clockAfter = await probeClockOffset(httpOrigin, 5);
  const expectedSeqList = [...expectedRange].sort((a, b) => a - b);
  const expectedKey = expectedSeqList.join(',');
  let rangeMismatches = 0;
  let worstClient = { clientIndex: 0, received: 0, maxLatencyMs: 0 };

  const latenciesMs = [];
  const clockOffset =
    clockBefore.offsetMs !== null && clockAfter.offsetMs !== null
      ? (clockBefore.offsetMs + clockAfter.offsetMs) / 2
      : (clockBefore.offsetMs ?? clockAfter.offsetMs);
  const clockDrift =
    clockBefore.offsetMs !== null && clockAfter.offsetMs !== null
      ? Math.abs(clockAfter.offsetMs - clockBefore.offsetMs)
      : 0;
  const uncertaintyMs =
    clockOffset !== null
      ? Math.max(clockBefore.uncertaintyMs, clockAfter.uncertaintyMs) + clockDrift / 2
      : Infinity;

  for (let i = 0; i < CLIENTS; i++) {
    const seqs = liveByClient[i];
    if (seqs.join(',') !== expectedKey) rangeMismatches++;
    let clientMaxLat = 0;
    for (const r of receiptsByClient[i]) {
      if (clockOffset !== null && Number.isFinite(r.serverTsMs)) {
        const estServerNowAtReceipt = r.receivedAtMs + clockOffset;
        const lat = Math.max(0, estServerNowAtReceipt - r.serverTsMs);
        latenciesMs.push(lat);
        if (lat > clientMaxLat) clientMaxLat = lat;
      }
    }
    if (seqs.length < worstClient.received || clientMaxLat > worstClient.maxLatencyMs) {
      worstClient = {
        clientIndex: i,
        received: seqs.length,
        maxLatencyMs: Number(clientMaxLat.toFixed(2)),
      };
    }
  }

  const arrivalTimes = [...firstSeenAt.entries()].sort((a, b) => a[0] - b[0]).map(([, ts]) => ts);
  const intervals = [];
  for (let i = 1; i < arrivalTimes.length; i++)
    intervals.push(arrivalTimes[i] - arrivalTimes[i - 1]);

  const evaluation = evaluateBenchmarkReceipts({
    clients: CLIENTS,
    deliveriesTarget: DELIVERIES,
    expectedRange,
    liveByClient,
    duplicates,
    outOfOrder,
    internalGaps,
    rangeMismatches,
    intervals,
    latenciesMs,
    uncertaintyMs,
  });

  console.log(
    JSON.stringify(
      {
        scope: 'synchronized-ws-benchmark',
        releaseSha,
        testLocation,
        measuredAt: new Date().toISOString(),
        url: WS_URL,
        clients: CLIENTS,
        deliveriesTarget: DELIVERIES,
        expectedWindow: `${expectedSeqList[0]}-${expectedSeqList[expectedSeqList.length - 1]}`,
        worstClient,
        clockOffsetBefore: clockBefore,
        clockOffsetAfter: clockAfter,
        clockDriftMs: Number(clockDrift.toFixed(2)),
        timestampSource: receiptsByClient[0]?.[0]?.tsField ?? 'unknown',
        unmeasuredSegments: [
          'Client-side React render paint time after WS frame receipt',
          'Internal PostgreSQL WAL fsync duration prior to commit completion',
        ],
        ...evaluation,
      },
      null,
      2,
    ),
  );

  if (!evaluation.passed) {
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
  } else {
    await runBenchmark();
  }
}
