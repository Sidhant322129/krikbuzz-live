import http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { ballWsMessageSchema, type BallWsMessage } from '@krikbuzz/shared';
import { attachWebSocketServer, type RealtimeHub } from '../realtime/websocket-server.js';
import { serializeBallToWsMessage } from '../realtime/replay-coordinator.js';
import type { MatchRepository, PersistedBall } from '../repositories/match.repository.js';
import { createLogger } from '../utils/logger.js';

const silentLogger = createLogger('silent');

function makeBall(
  matchId: string,
  seq: number,
  overrides: Partial<PersistedBall> = {},
): PersistedBall {
  return {
    id: randomUUID(),
    matchId,
    matchCycleId: 'cycle-1',
    inningsId: 'inn-1',
    inningsNumber: 1,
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
    secondaryExtraType: 'none',
    secondaryExtraRuns: 0,
    totalRuns: seq % 4 === 0 ? 4 : 1,
    isWicket: false,
    wicketType: null,
    dismissedPlayerId: null,
    boundaryType: seq % 4 === 0 ? 'four' : 'none',
    freeHitDelivery: false,
    isLegalDelivery: true,
    bowledAt: new Date().toISOString(),
    ...overrides,
  };
}

function createInMemoryMatchRepo(
  initial: Record<string, PersistedBall[]>,
  options?: { onGetLastSeq?: () => Promise<void> },
) {
  const store = new Map<string, PersistedBall[]>(
    Object.entries(initial).map(([k, v]) => [k, [...v]]),
  );

  const repo: MatchRepository = {
    async listMatches() {
      return [];
    },
    async getMatchById() {
      return null;
    },
    async getLastSeq(matchId) {
      if (options?.onGetLastSeq) await options.onGetLastSeq();
      const arr = store.get(matchId);
      if (!arr) return null;
      return arr.length > 0 ? arr[arr.length - 1]!.seq : 0;
    },
    async getBallsSince(matchId, sinceSeq) {
      return (store.get(matchId) ?? []).filter((b) => b.seq > sinceSeq);
    },
    async getBallsRange(matchId, afterSeq, throughSeq, pageSize = 200) {
      return (store.get(matchId) ?? [])
        .filter((b) => b.seq > afterSeq && b.seq <= throughSeq)
        .slice(0, pageSize);
    },
    async persistBallAtomically() {
      throw new Error('unused');
    },
  };

  function appendBall(ball: PersistedBall) {
    const arr = store.get(ball.matchId) ?? [];
    arr.push(ball);
    store.set(ball.matchId, arr);
  }

  return { repo, appendBall };
}

function waitForMessages(ws: WebSocket, count: number, timeoutMs = 5000): Promise<BallWsMessage[]> {
  return new Promise((resolve, reject) => {
    const received: BallWsMessage[] = [];
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for ${count} messages; got ${received.length}`)),
      timeoutMs,
    );

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as BallWsMessage;
      received.push(parsed);
      if (received.length >= count) {
        clearTimeout(timer);
        resolve(received);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('Phase 3.2 Native WebSocket Server & Resilient Replay', () => {
  let server: http.Server | null = null;
  let hub: RealtimeHub | null = null;

  async function startHub(
    repo: MatchRepository,
    opts?: { replayPageSize?: number; allowedOrigins?: string[] },
  ): Promise<string> {
    server = http.createServer();
    hub = attachWebSocketServer({
      server,
      matchRepository: repo,
      logger: silentLogger,
      heartbeatIntervalMs: 60_000,
      replayPageSize: opts?.replayPageSize ?? 200,
      ...(opts?.allowedOrigins ? { allowedOrigins: opts.allowedOrigins } : {}),
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    return `ws://127.0.0.1:${port}`;
  }

  afterEach(async () => {
    if (hub) {
      await hub.close();
      hub = null;
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('replays 1,000 missed deliveries with zero gaps/duplicates and no 200/500 cap', async () => {
    const balls = Array.from({ length: 1000 }, (_, i) => makeBall('demo', i + 1));
    const { repo } = createInMemoryMatchRepo({ demo: balls });
    const baseUrl = await startHub(repo, { replayPageSize: 150 });

    const ws = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`);
    const msgs = await waitForMessages(ws, 1000, 10_000);
    ws.close();

    expect(msgs).toHaveLength(1000);
    expect(ballWsMessageSchema.safeParse(msgs[0]).success).toBe(true);
    for (let i = 0; i < 1000; i++) {
      expect(msgs[i]!.type).toBe('ball');
      expect(msgs[i]!.seq).toBe(i + 1);
      expect(Number.isInteger(msgs[i]!.seq)).toBe(true);
      expect(msgs[i]!.replayed).toBe(true);
    }
  });

  it('buffers live deliveries arriving DURING replay and transitions race-free', async () => {
    const initial = [1, 2, 3, 4, 5].map((s) => makeBall('demo', s));
    let injectedLive = false;
    const { repo, appendBall } = createInMemoryMatchRepo(
      { demo: initial },
      {
        onGetLastSeq: async () => {
          // Simulate live ball 6 & 7 committing while replay reads watermark = 5!
          if (!injectedLive && hub) {
            injectedLive = true;
            setTimeout(() => {
              const b6 = makeBall('demo', 6);
              const b7 = makeBall('demo', 7);
              appendBall(b6);
              appendBall(b7);
              hub!.broadcaster.broadcastBall(serializeBallToWsMessage(b6, false));
              // Duplicate broadcast of 6 must be suppressed!
              hub!.broadcaster.broadcastBall(serializeBallToWsMessage(b6, false));
              hub!.broadcaster.broadcastBall(serializeBallToWsMessage(b7, false));
            }, 5);
          }
        },
      },
    );

    const baseUrl = await startHub(repo);
    const ws = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`);
    const msgs = await waitForMessages(ws, 7, 5000);
    ws.close();

    expect(msgs.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('isolates matches strictly so match B deliveries never leak to match A', async () => {
    const { repo } = createInMemoryMatchRepo({
      demo: [],
      other: [],
    });
    const baseUrl = await startHub(repo);

    const wsA = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve) => wsA.once('open', resolve));
    await new Promise((r) => setTimeout(r, 30));

    const gotPromise = waitForMessages(wsA, 1, 2000);
    hub!.broadcaster.broadcastBall(serializeBallToWsMessage(makeBall('other', 1), false));
    hub!.broadcaster.broadcastBall(serializeBallToWsMessage(makeBall('demo', 1), false));
    const got = await gotPromise;
    wsA.close();

    expect(got).toHaveLength(1);
    expect(got[0]!.matchId).toBe('demo');
    expect(got[0]!.seq).toBe(1);
  });

  it('rejects invalid paths, missing matchId, negative/decimal since, and read-only writes', async () => {
    const { repo } = createInMemoryMatchRepo({ demo: [] });
    const baseUrl = await startHub(repo);

    const expectReject = (url: string) =>
      new Promise<void>((resolve) => {
        const ws = new WebSocket(url);
        ws.once('error', () => resolve());
        ws.once('unexpected-response', () => resolve());
      });

    await expectReject(`${baseUrl}/wrong`);
    await expectReject(`${baseUrl}/ws?since=0`);
    await expectReject(`${baseUrl}/ws?matchId=demo&since=-1`);
    await expectReject(`${baseUrl}/ws?matchId=demo&since=1.5`);

    // Valid connection rejects client-submitted ball message
    const ws = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve) => ws.once('open', resolve));
    const errPromise = new Promise<{ type: string; code: string }>((resolve) => {
      ws.once('message', (raw) => resolve(JSON.parse(raw.toString())));
    });
    ws.send(JSON.stringify({ type: 'ball', seq: 999 }));
    const errMsg = await errPromise;
    ws.close();

    expect(errMsg.type).toBe('error');
    expect(errMsg.code).toBe('READ_ONLY_STREAM');
  });

  it('preserves second-innings number, secondary extras, boundaryType and freeHitDelivery on replay', async () => {
    const inn2Ball = makeBall('demo', 121, {
      inningsId: 'inn-2',
      inningsNumber: 2,
      extraType: 'no_ball',
      extraRuns: 2,
      secondaryExtraType: 'bye',
      secondaryExtraRuns: 1,
      batterRuns: 0,
      totalRuns: 2,
      boundaryType: 'none',
      freeHitDelivery: true,
      isLegalDelivery: false,
    });
    const { repo } = createInMemoryMatchRepo({ demo: [inn2Ball] });
    const baseUrl = await startHub(repo);

    const ws = new WebSocket(`${baseUrl}/ws?matchId=demo&since=120`);
    const msgs = await waitForMessages(ws, 1, 3000);
    ws.close();

    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toEqual(
      expect.objectContaining({
        type: 'ball',
        seq: 121,
        inningsNumber: 2,
        extraType: 'no_ball',
        secondaryExtraType: 'bye',
        secondaryExtraRuns: 1,
        freeHitDelivery: true,
        replayed: true,
      }),
    );
  });

  it('allows same-origin upgrades and CLI clients while rejecting foreign cross-origin browsers', async () => {
    const { repo } = createInMemoryMatchRepo({ demo: [] });
    const baseUrl = await startHub(repo, { allowedOrigins: ['http://localhost:5173'] });
    const port = new URL(baseUrl).port;

    // Same-origin header allowed even when APP_ORIGIN names dev port 5173
    const sameOriginWs = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`, {
      headers: { origin: `http://127.0.0.1:${port}` },
    });
    await new Promise<void>((resolve, reject) => {
      sameOriginWs.once('open', () => resolve());
      sameOriginWs.once('error', reject);
    });
    sameOriginWs.close();

    // Explicitly allowed dev origin permitted
    const allowedWs = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`, {
      headers: { origin: 'http://localhost:5173' },
    });
    await new Promise<void>((resolve, reject) => {
      allowedWs.once('open', () => resolve());
      allowedWs.once('error', reject);
    });
    allowedWs.close();

    // Foreign cross-origin browser rejected with 403
    const status = await new Promise<number>((resolve, reject) => {
      const evilWs = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`, {
        headers: { origin: 'https://evil.example.com' },
      });
      evilWs.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      evilWs.once('open', () => {
        evilWs.close();
        reject(new Error('Foreign origin should have been rejected'));
      });
    });
    expect(status).toBe(403);
  });
});
