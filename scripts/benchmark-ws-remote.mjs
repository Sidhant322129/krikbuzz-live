import WebSocket from 'ws';

/**
 * Remote wss:// WebSocket benchmark harness.
 * Usage:
 *   $env:WS_URL="wss://<domain>/ws?matchId=demo&since=100"
 *   node scripts/benchmark-ws-remote.mjs
 *
 * Separates historical replay (replayed: true) from live (replayed: false),
 * enforces identical contiguous live sequence ranges across ALL clients,
 * detects internal gaps even when message counts match, and exits non-zero on failure.
 */
const WS_URL = process.env.WS_URL;
const CLIENTS = Number(process.env.WS_CLIENTS ?? 50);
const DELIVERIES = Number(process.env.WS_DELIVERIES ?? 30);
const TIMEOUT_MS = Number(process.env.WS_TIMEOUT_MS ?? 120_000);

if (!WS_URL) {
  console.error('Set WS_URL (e.g. wss://<domain>/ws?matchId=demo&since=<seq>)');
  process.exit(1);
}

const replayedByClient = Array.from({ length: CLIENTS }, () => []);
const liveByClient = Array.from({ length: CLIENTS }, () => []);
const firstSeenAt = new Map();
let duplicates = 0;
let outOfOrder = 0;
let internalGaps = 0;

const sockets = await Promise.all(
  Array.from(
    { length: CLIENTS },
    (_, idx) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(WS_URL);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type !== 'ball') return;

          const target = msg.replayed ? replayedByClient[idx] : liveByClient[idx];
          const prev = target[target.length - 1];
          if (prev !== undefined) {
            if (msg.seq === prev) duplicates++;
            else if (msg.seq < prev) outOfOrder++;
            else if (msg.seq !== prev + 1) internalGaps++;
          }
          target.push(msg.seq);

          if (!msg.replayed && !firstSeenAt.has(msg.seq)) {
            firstSeenAt.set(msg.seq, performance.now());
          }
        });
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      }),
  ),
);

const startedAt = performance.now();
while (performance.now() - startedAt < TIMEOUT_MS) {
  const minLive = Math.min(...liveByClient.map((a) => a.length));
  if (minLive >= DELIVERIES) break;
  await new Promise((r) => setTimeout(r, 250));
}

for (const ws of sockets) ws.close();

// Verify identical expected contiguous live sequence range across ALL clients.
const baseline = liveByClient[0].slice(0, DELIVERIES);
const expectedKey = baseline.join(',');
let rangeMismatches = 0;
for (const arr of liveByClient) {
  if (arr.slice(0, DELIVERIES).join(',') !== expectedKey) {
    rangeMismatches++;
  }
}

const arrivalTimes = [...firstSeenAt.entries()].sort((a, b) => a[0] - b[0]).map(([, ts]) => ts);
const intervals = [];
for (let i = 1; i < arrivalTimes.length; i++) intervals.push(arrivalTimes[i] - arrivalTimes[i - 1]);
const sorted = [...intervals].sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

const expected = CLIENTS * DELIVERIES;
const actual = liveByClient.reduce((sum, a) => sum + Math.min(a.length, DELIVERIES), 0);
const passed =
  actual === expected &&
  duplicates === 0 &&
  outOfOrder === 0 &&
  internalGaps === 0 &&
  rangeMismatches === 0;

console.log(
  JSON.stringify(
    {
      scope: 'remote-deployed-wss-benchmark',
      passed,
      url: WS_URL,
      clients: CLIENTS,
      deliveriesTarget: DELIVERIES,
      expectedLiveMessages: expected,
      actualLiveMessages: actual,
      missingLiveMessages: expected - actual,
      replayedMessagesTotal: replayedByClient.reduce((sum, a) => sum + a.length, 0),
      duplicateMessages: duplicates,
      outOfOrderMessages: outOfOrder,
      internalGaps,
      rangeMismatches,
      firstLiveSeq: baseline[0] ?? null,
      lastLiveSeq: baseline[baseline.length - 1] ?? null,
      intervalCount: intervals.length,
      p50IntervalMs: Number(pct(50).toFixed(1)),
      p95IntervalMs: Number(pct(95).toFixed(1)),
      p99IntervalMs: Number(pct(99).toFixed(1)),
      maxIntervalMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(1)),
      intervalsOver3000Ms: intervals.filter((x) => x > 3000).length,
      clockSyncNote:
        'Intervals measured using single local monotonic clock; server->client one-way latency omitted due to unsynchronized clocks.',
    },
    null,
    2,
  ),
);

if (!passed) {
  process.exit(1);
}
