import type {
  BallWsMessage,
  ChatWsMessage,
  CommentaryReadyWsMessage,
  InningsSummaryReadyWsMessage,
  LeaderboardUpdatedWsMessage,
  OverSettledWsMessage,
  PredictionLockedWsMessage,
} from '@krikbuzz/shared';
import type { ConnectionRegistry } from './connection-registry.js';
import { bufferLiveEvent, safeSendJson } from './replay-coordinator.js';
import type { RealtimeMetrics } from './realtime-metrics.js';

export type NonBallBroadcastMessage =
  | PredictionLockedWsMessage
  | OverSettledWsMessage
  | LeaderboardUpdatedWsMessage
  | ChatWsMessage
  | CommentaryReadyWsMessage
  | InningsSummaryReadyWsMessage;

/**
 * Post-commit match broadcaster.
 * Serializes each message ONCE per event and fans out to every subscriber
 * of that matchId without querying PostgreSQL per connected fan.
 * Non-ball events NEVER advance conn.lastSentSeq.
 */
export class MatchBroadcaster {
  constructor(
    private readonly registry: ConnectionRegistry,
    private readonly metrics: RealtimeMetrics,
  ) {}

  broadcastBall(message: BallWsMessage): void {
    const start = performance.now();
    const room = this.registry.getRoom(message.matchId);
    if (!room || room.size === 0) {
      this.metrics.recordBroadcastDuration(performance.now() - start);
      return;
    }

    const liveFrame: BallWsMessage = {
      ...message,
      committedAt: message.committedAt ?? new Date().toISOString(),
      replayed: false,
    };
    const serialized = JSON.stringify(liveFrame);

    for (const conn of room) {
      if (conn.disconnected) continue;

      if (conn.syncState === 'replaying') {
        bufferLiveEvent(conn, liveFrame, this.metrics);
        continue;
      }

      if (liveFrame.seq <= conn.lastSentSeq) {
        this.metrics.recordDuplicatePrevented();
        continue;
      }

      if (safeSendJson(conn, serialized, this.metrics)) {
        conn.lastSentSeq = liveFrame.seq;
        this.metrics.recordLiveBroadcast(1);
      }
    }

    this.metrics.recordBroadcastDuration(performance.now() - start);
  }

  broadcastMatchEvent(message: NonBallBroadcastMessage): void {
    const room = this.registry.getRoom(message.matchId);
    if (!room || room.size === 0) return;

    const serialized = JSON.stringify(message);
    for (const conn of room) {
      if (conn.disconnected) continue;
      safeSendJson(conn, serialized, this.metrics);
    }
  }
}
