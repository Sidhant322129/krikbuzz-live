import type { BallWsMessage } from '@krikbuzz/shared';
import type { ConnectionRegistry } from './connection-registry.js';
import { bufferLiveEvent, safeSendJson } from './replay-coordinator.js';
import type { RealtimeMetrics } from './realtime-metrics.js';

/**
 * Post-commit match broadcaster.
 * Serializes a live BallWsMessage ONCE per delivery and fans out to every subscriber
 * of that matchId without querying PostgreSQL per connected fan.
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

    const liveFrame: BallWsMessage = { ...message, replayed: false };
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
}
