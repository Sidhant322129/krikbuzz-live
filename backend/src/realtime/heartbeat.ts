import WebSocket from 'ws';
import type { ConnectionRegistry } from './connection-registry.js';

export interface HeartbeatHandle {
  stop(): void;
}

/**
 * Centralized WebSocket ping/pong heartbeat sweep.
 * Avoids allocating a separate timer per connected client.
 */
export function startHeartbeat(
  registry: ConnectionRegistry,
  intervalMs: number = 20_000,
): HeartbeatHandle {
  const timer = setInterval(() => {
    for (const conn of registry.getAllConnections()) {
      if (conn.socket.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (!conn.isAlive) {
        conn.socket.terminate();
        continue;
      }
      conn.isAlive = false;
      try {
        conn.socket.ping();
      } catch {
        conn.socket.terminate();
      }
    }
  }, intervalMs);

  timer.unref();

  return {
    stop(): void {
      clearInterval(timer);
    },
  };
}
