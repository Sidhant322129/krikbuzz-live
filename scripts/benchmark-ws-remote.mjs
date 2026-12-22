import WebSocket from 'ws';

/**
 * Remote wss:// WebSocket benchmark harness.
 * Usage:
 *   $env:WS_URL="wss://<domain>/ws?matchId=demo&since=100"
 *   node scripts/benchmark-ws-remote.mjs
 *
 * Clock-sync note: Inter-delivery arrival intervals are measured using this single
 * harness's monotonic performance.now() clock. One-way server->client latency is NOT
 * computed by subtracting unrelated remote clocks (to avoid clock-skew distortion).
 */
const WS_URL = process.env.WS_URL;
const CLIENTS = Number(process.env.WS_CLIENTS ?? 50);
const DELIVERIES = Number(process.env.WS_DELIVERIES ?? 30);
const TIMEOUT_MS = Number(process.env.WS_TIMEOUT_MS ?? 120_000);

if (!WS_URL) {
  console.error('Set WS_URL (e.g. wss://<domain>/ws?matchId=demo&since=<seq>)');
  process.exit(1);
}

const receivedByClient = Array.from({ length: CLIENTS }, () => []);
const firstSeenAt = new Map();
let duplicates = 0;
let outOfOrder = 0;

const sockets = await Promise.all(
  Array.from(
    { length: CLIENTS },
    (_, idx) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(WS_URL);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type !== 'ball') return;
          const arr = receivedByClient[idx];
          const prev = arr[arr.length - 1] ?? 0;
          if (msg.seq === prev) duplicates++;
          else if (msg.seq < prev) outOfOrder++;
          arr.push(msg.seq);
          if (!firstSeenAt.has(msg.seq)) firstSeenAt.set(msg.seq, performance.now());
        });
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      }),
  ),
);

const startedAt = performance.now();
while (performance.now() - startedAt < TIMEOUT_MS) {
  const minCount = Math.min(...receivedByClient.map((a) => a.length));
  if (minCount >= DELIVERIES) break;
  await new Promise((r) => setTimeout(r, 250));
}

for (const ws of sockets) ws.close();

const arrivalTimes = [...firstSeenAt.entries()].sort((a, b) => a[0] - b[0]).map(([, ts]) => ts);
const intervals = [];
for (let i = 1; i < arrivalTimes.length; i++) intervals.push(arrivalTimes[i] - arrivalTimes[i - 1]);
const sorted = [...intervals].sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

const expected = CLIENTS * DELIVERIES;
const actual = receivedByClient.reduce((sum, a) => sum + Math.min(a.length, DELIVERIES), 0);

console.log(
  JSON.stringify(
    {
      scope: 'remote-deployed-wss-benchmark',
      url: WS_URL,
      clients: CLIENTS,
      deliveriesTarget: DELIVERIES,
      expectedMessages: expected,
      actualMessages: actual,
      missingMessages: expected - actual,
      duplicateMessages: duplicates,
      outOfOrderMessages: outOfOrder,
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
