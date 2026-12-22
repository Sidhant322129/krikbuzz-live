import WebSocket from 'ws';
import type { BallWsMessage } from '@krikbuzz/shared';
import type { MatchRepository, PersistedBall } from '../repositories/match.repository.js';
import type { ClientConnection } from './connection-registry.js';
import type { RealtimeMetrics } from './realtime-metrics.js';

const DEFAULT_PAGE_SIZE = 200;
const MAX_BUFFER_MESSAGES = 500;
const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MiB slow-client threshold

export function serializeBallToWsMessage(ball: PersistedBall, replayed: boolean): BallWsMessage {
  return {
    type: 'ball',
    matchId: ball.matchId,
    seq: ball.seq,
    cycleId: ball.matchCycleId,
    inningsNumber: ball.inningsNumber,
    overNumber: ball.overNumber,
    deliveryIndex: ball.deliveryIndex,
    legalBallCount: ball.legalBallCount,
    strikerId: ball.strikerId,
    nonStrikerId: ball.nonStrikerId,
    bowlerId: ball.bowlerId,
    batterRuns: ball.batterRuns,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType,
    secondaryExtraType: ball.secondaryExtraType,
    secondaryExtraRuns: ball.secondaryExtraRuns,
    totalRuns: ball.totalRuns,
    isLegalDelivery: ball.isLegalDelivery,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayerId: ball.dismissedPlayerId,
    boundaryType: ball.boundaryType,
    freeHitDelivery: ball.freeHitDelivery,
    bowledAt: ball.bowledAt,
    replayed,
  };
}

export function safeSendJson(
  conn: ClientConnection,
  payload: string,
  metrics: RealtimeMetrics,
): boolean {
  if (conn.disconnected || conn.socket.readyState !== WebSocket.OPEN) {
    return false;
  }
  if (conn.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
    metrics.recordSlowDisconnect();
    try {
      conn.socket.close(1013, 'Slow consumer; reconnect with last received seq');
    } catch {
      conn.socket.terminate();
    }
    return false;
  }
  try {
    conn.socket.send(payload);
    return true;
  } catch {
    metrics.recordFailedSend();
    return false;
  }
}

export function bufferLiveEvent(
  conn: ClientConnection,
  msg: BallWsMessage,
  metrics: RealtimeMetrics,
): void {
  if (conn.buffer.length >= MAX_BUFFER_MESSAGES) {
    metrics.recordSlowDisconnect();
    try {
      conn.socket.close(1013, 'Replay buffer exceeded; reconnect with last received seq');
    } catch {
      conn.socket.terminate();
    }
    return;
  }
  conn.buffer.push(msg);
}

/**
 * Race-free replay-to-live coordinator.
 *
 * Precondition: conn is ALREADY registered in ConnectionRegistry with syncState = 'replaying',
 * so any live delivery committed while replay runs is appended to conn.buffer.
 *
 * Steps:
 * 1. Read committed watermark (last_seq).
 * 2. Stream keyset pages: since < seq <= watermark (no 200/500 cap).
 * 3. Discard buffered frames with seq <= watermark.
 * 4. Sort & drain remaining buffered live frames strictly ascending (deduplicated).
 * 5. Flip conn.syncState = 'live' synchronously (zero async race window in single-threaded JS).
 */
export async function runReplayToLive(
  conn: ClientConnection,
  sinceSeq: number,
  matchRepository: MatchRepository,
  metrics: RealtimeMetrics,
  pageSize: number = DEFAULT_PAGE_SIZE,
): Promise<void> {
  const watermark = (await matchRepository.getLastSeq(conn.matchId)) ?? 0;

  let cursor = sinceSeq;
  while (cursor < watermark && !conn.disconnected && conn.socket.readyState === WebSocket.OPEN) {
    const page = await matchRepository.getBallsRange(conn.matchId, cursor, watermark, pageSize);
    if (page.length === 0) {
      break;
    }

    for (const ball of page) {
      if (conn.disconnected || conn.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (ball.seq <= conn.lastSentSeq) {
        metrics.recordDuplicatePrevented();
        continue;
      }
      const frame = serializeBallToWsMessage(ball, true);
      if (!safeSendJson(conn, JSON.stringify(frame), metrics)) {
        return;
      }
      conn.lastSentSeq = ball.seq;
      metrics.recordReplay(1);
    }

    cursor = page[page.length - 1]!.seq;
  }

  if (conn.disconnected || conn.socket.readyState !== WebSocket.OPEN) {
    return;
  }

  // Drain live events buffered during replay, discarding any already covered by watermark.
  const pending = conn.buffer.filter((m) => m.seq > conn.lastSentSeq).sort((a, b) => a.seq - b.seq);
  conn.buffer = [];

  for (const frame of pending) {
    if (frame.seq <= conn.lastSentSeq) {
      metrics.recordDuplicatePrevented();
      continue;
    }
    if (!safeSendJson(conn, JSON.stringify(frame), metrics)) {
      return;
    }
    conn.lastSentSeq = frame.seq;
    metrics.recordLiveBroadcast(1);
  }

  // Synchronous handoff to live mode — zero async window between buffer drain and live flip.
  conn.syncState = 'live';
}
