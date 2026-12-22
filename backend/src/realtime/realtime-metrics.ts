export interface RealtimeMetricsSnapshot {
  activeConnections: number;
  connectionsPerMatch: Record<string, number>;
  totalConnections: number;
  disconnections: number;
  replayedDeliveries: number;
  liveDeliveriesBroadcast: number;
  duplicateMessagesPrevented: number;
  sequenceGapsRecovered: number;
  failedSocketSends: number;
  slowClientsDisconnected: number;
  lastBroadcastDurationMs: number;
}

export class RealtimeMetrics {
  private active = 0;
  private perMatch = new Map<string, number>();
  private total = 0;
  private disconnects = 0;
  private replayed = 0;
  private liveBroadcast = 0;
  private duplicates = 0;
  private gapsRecovered = 0;
  private failedSends = 0;
  private slowDisconnects = 0;
  private lastBroadcastMs = 0;

  onConnect(matchId: string): void {
    this.active += 1;
    this.total += 1;
    this.perMatch.set(matchId, (this.perMatch.get(matchId) ?? 0) + 1);
  }

  onDisconnect(matchId: string): void {
    this.active = Math.max(0, this.active - 1);
    this.disconnects += 1;
    const next = (this.perMatch.get(matchId) ?? 1) - 1;
    if (next <= 0) {
      this.perMatch.delete(matchId);
    } else {
      this.perMatch.set(matchId, next);
    }
  }

  recordReplay(count: number = 1): void {
    this.replayed += count;
  }

  recordLiveBroadcast(count: number = 1): void {
    this.liveBroadcast += count;
  }

  recordDuplicatePrevented(): void {
    this.duplicates += 1;
  }

  recordGapRecovered(count: number = 1): void {
    this.gapsRecovered += count;
  }

  recordFailedSend(): void {
    this.failedSends += 1;
  }

  recordSlowDisconnect(): void {
    this.slowDisconnects += 1;
  }

  recordBroadcastDuration(ms: number): void {
    this.lastBroadcastMs = ms;
  }

  snapshot(): RealtimeMetricsSnapshot {
    const connectionsPerMatch: Record<string, number> = {};
    for (const [matchId, count] of this.perMatch.entries()) {
      connectionsPerMatch[matchId] = count;
    }
    return {
      activeConnections: this.active,
      connectionsPerMatch,
      totalConnections: this.total,
      disconnections: this.disconnects,
      replayedDeliveries: this.replayed,
      liveDeliveriesBroadcast: this.liveBroadcast,
      duplicateMessagesPrevented: this.duplicates,
      sequenceGapsRecovered: this.gapsRecovered,
      failedSocketSends: this.failedSends,
      slowClientsDisconnected: this.slowDisconnects,
      lastBroadcastDurationMs: Number(this.lastBroadcastMs.toFixed(3)),
    };
  }
}
