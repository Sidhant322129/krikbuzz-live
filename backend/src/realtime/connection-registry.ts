import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import type { BallWsMessage } from '@krikbuzz/shared';

export type ClientSyncState = 'replaying' | 'live';

export interface ClientConnection {
  readonly id: string;
  readonly matchId: string;
  readonly socket: WebSocket;
  readonly connectedAt: number;
  lastSentSeq: number;
  syncState: ClientSyncState;
  buffer: BallWsMessage[];
  isAlive: boolean;
  disconnected: boolean;
}

/**
 * Match-specific WebSocket connection registry.
 * Isolates broadcasts strictly per matchId and deletes empty rooms to prevent leaks.
 */
export class ConnectionRegistry {
  private readonly rooms = new Map<string, Set<ClientConnection>>();

  register(matchId: string, socket: WebSocket, initialSinceSeq: number): ClientConnection {
    const conn: ClientConnection = {
      id: randomUUID(),
      matchId,
      socket,
      connectedAt: Date.now(),
      lastSentSeq: initialSinceSeq,
      syncState: 'replaying',
      buffer: [],
      isAlive: true,
      disconnected: false,
    };

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(conn);
    return conn;
  }

  unregister(conn: ClientConnection): void {
    conn.disconnected = true;
    conn.buffer = [];
    const room = this.rooms.get(conn.matchId);
    if (!room) return;
    room.delete(conn);
    if (room.size === 0) {
      this.rooms.delete(conn.matchId);
    }
  }

  getRoom(matchId: string): ReadonlySet<ClientConnection> | undefined {
    return this.rooms.get(matchId);
  }

  getAllConnections(): ClientConnection[] {
    const all: ClientConnection[] = [];
    for (const room of this.rooms.values()) {
      for (const conn of room) {
        all.push(conn);
      }
    }
    return all;
  }

  getTotalCount(): number {
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.size;
    }
    return total;
  }
}
