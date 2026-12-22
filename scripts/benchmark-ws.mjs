import http from 'node:http';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { attachWebSocketServer } from '../backend/dist/realtime/websocket-server.js';
import { serializeBallToWsMessage } from '../backend/dist/realtime/replay-coordinator.js';
import { createLogger } from '../backend/dist/utils/logger.js';

const CLIENTS = Number(process.env.WS_BENCH_CLIENTS ?? 50);
const DELIVERIES = Number(process.env.WS_BENCH_DELIVERIES ?? 30);
const INTERVAL_MS = Number(process.env.WS_BENCH_INTERVAL_MS ?? 100);
const MATCH_ID = process.env.WS_BENCH_MATCH_ID ?? 'demo';

function makeBall(seq) {
  return {
    id: randomUUID(),
    matchId: MATCH_ID,
    matchCycleId: 'bench-cycle-1',
    inningsId: 'bench-inn-1',
    seq,
    overNumber: Math.floor((seq - 1) / 6),
    deliveryIndex: ((seq - 1) % 6) + 1,
    legalBallCount: ((seq - 1) % 6) + 1,
    strikerId: 'H1',
    nonStrikerId: 'H2',
    bowlerId: 'A1',
    batterRuns: seq % 4 === 0 ? 4 : 1,
    extraRuns: 0,
    extraType: 'none',
    totalRuns: seq % 4 === 0 ? 4 : 1,
    isWicket: false,
    wicketType: null,
    dismissedPlayerId: null,
    isLegalDelivery: true,
    bowledAt: new Date().toISOString(),
  };
}

const balls = [];
const mockRepo = {
  async listMatches() {
    return [];
  },
  async getMatchById() {
    return null;
  },
  async getLastSeq() {
    return balls.length;
  },
  async getBallsSince(_, since) {
    return balls.filter((b) => b.seq > since);
  },
  async getBallsRange(_, after, through, page = 200) {
    return balls.filter((b) => b.seq > after && b.seq <= through).slice(0, page);
  },
  async persistBallAtomically() {
    throw new Error('unused');
  },
};

const server = http.createServer();
const hub = attachWebSocketServer({
  server,
  matchRepository: mockRepo,
  logger: createLogger('error'),
  heartbeatIntervalMs: 60_000,
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`;

const sentAt = new Map();
const latencies = [];
const clientSeqs = Array.from({ length: CLIENTS }, () => []);
let duplicates = 0;
let outOfOrder = 0;

const sockets = await Promise.all(
  Array.from(
    { length: CLIENTS },
    (_, idx) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('message', (raw) => {
          const recvAt = performance.now();
          const msg = JSON.parse(raw.toString());
          const arr = clientSeqs[idx];
          const prev = arr[arr.length - 1] ?? 0;
          if (msg.seq === prev) duplicates++;
          else if (msg.seq < prev) outOfOrder++;
          arr.push(msg.seq);
          const sTime = sentAt.get(msg.seq);
          if (sTime !== undefined) latencies.push(recvAt - sTime);
        });
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      }),
  ),
);

// Allow all 50 clients to finish initial replay (watermark = 0) and flip to 'live'.
await new Promise((r) => setTimeout(r, 150));

for (let seq = 1; seq <= DELIVERIES; seq++) {
  const b = makeBall(seq);
  balls.push(b);
  const frame = serializeBallToWsMessage(b, false);
  sentAt.set(seq, performance.now());
  hub.broadcaster.broadcastBall(frame);
  await new Promise((r) => setTimeout(r, INTERVAL_MS));
}

await new Promise((r) => setTimeout(r, 200));

for (const ws of sockets) ws.close();
await hub.close();
await new Promise((r) => server.close(r));

const expected = CLIENTS * DELIVERIES;
const actual = clientSeqs.reduce((sum, arr) => sum + arr.length, 0);
const sorted = [...latencies].sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;

console.log(
  JSON.stringify(
    {
      scope: 'local-single-process-monotonic-harness',
      clients: CLIENTS,
      deliveries: DELIVERIES,
      expectedMessages: expected,
      actualMessages: actual,
      missingMessages: expected - actual,
      duplicateMessages: duplicates,
      outOfOrderMessages: outOfOrder,
      minLatencyMs: Number((sorted[0] ?? 0).toFixed(3)),
      meanLatencyMs: Number(mean.toFixed(3)),
      p50LatencyMs: Number(pct(50).toFixed(3)),
      p95LatencyMs: Number(pct(95).toFixed(3)),
      p99LatencyMs: Number(pct(99).toFixed(3)),
      maxLatencyMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
      over1000Ms: sorted.filter((x) => x > 1000).length,
      metrics: hub.metrics.snapshot(),
    },
    null,
    2,
  ),
);

if (actual !== expected || duplicates > 0 || outOfOrder > 0) {
  process.exit(1);
}
