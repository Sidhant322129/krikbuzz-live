import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseWsSinceParam } from '@krikbuzz/shared';
import type { MatchRepository } from '../repositories/match.repository.js';
import type { Logger } from '../utils/logger.js';
import { ConnectionRegistry } from './connection-registry.js';
import { startHeartbeat } from './heartbeat.js';
import { MatchBroadcaster } from './match-broadcaster.js';
import { runReplayToLive } from './replay-coordinator.js';
import { RealtimeMetrics } from './realtime-metrics.js';

export interface AttachWebSocketOptions {
  server: http.Server;
  matchRepository: MatchRepository | null;
  logger: Logger;
  heartbeatIntervalMs?: number;
  replayPageSize?: number;
  maxConnections?: number;
  allowedOrigins?: string[];
}

export interface RealtimeHub {
  registry: ConnectionRegistry;
  broadcaster: MatchBroadcaster;
  metrics: RealtimeMetrics;
  close(): Promise<void>;
}

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function attachWebSocketServer(options: AttachWebSocketOptions): RealtimeHub {
  const registry = new ConnectionRegistry();
  const metrics = new RealtimeMetrics();
  const broadcaster = new MatchBroadcaster(registry, metrics);
  const maxConnections = options.maxConnections ?? 1000;
  const heartbeat = startHeartbeat(registry, options.heartbeatIntervalMs ?? 20_000);

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 4 * 1024, // 4 KiB max inbound message
  });

  const handleUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer): void => {
    const rawUrl = req.url ?? '/';
    let url: URL;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (url.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    // Origin check: always permit same-origin upgrades and explicitly configured allowedOrigins,
    // reject unrelated cross-origin browser upgrades with 403, and allow CLI clients omitting Origin.
    const origin = req.headers.origin;
    if (origin && options.allowedOrigins && options.allowedOrigins.length > 0) {
      let isSameOrigin = false;
      try {
        const parsedOrigin = new URL(origin);
        const hostHeader = (req.headers.host ?? '').toLowerCase();
        isSameOrigin = Boolean(hostHeader) && parsedOrigin.host.toLowerCase() === hostHeader;
      } catch {
        isSameOrigin = false;
      }
      if (!isSameOrigin && !options.allowedOrigins.includes(origin)) {
        rejectUpgrade(socket, 403, 'Forbidden');
        return;
      }
    }

    if (registry.getTotalCount() >= maxConnections) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    const matchId = (url.searchParams.get('matchId') ?? '').trim();
    if (!matchId || matchId.length > 64) {
      rejectUpgrade(socket, 400, 'Missing or invalid matchId');
      return;
    }

    const since = parseWsSinceParam(url.searchParams.get('since'));
    if (since === null) {
      rejectUpgrade(socket, 400, 'Invalid since parameter');
      return;
    }

    if (!options.matchRepository) {
      rejectUpgrade(socket, 503, 'Match repository unavailable');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      void handleConnection(ws, matchId, since);
    });
  };

  async function handleConnection(ws: WebSocket, matchId: string, since: number): Promise<void> {
    // Register immediately in 'replaying' mode BEFORE awaiting DB watermark!
    const conn = registry.register(matchId, ws, since);
    metrics.onConnect(matchId);

    const cleanup = () => {
      if (conn.disconnected) return;
      registry.unregister(conn);
      metrics.onDisconnect(matchId);
    };

    ws.on('pong', () => {
      conn.isAlive = true;
    });

    ws.on('close', cleanup);
    ws.on('error', () => {
      cleanup();
    });

    // Reject client-submitted authoritative ball/score messages cleanly.
    ws.on('message', () => {
      try {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'READ_ONLY_STREAM',
            message: 'WebSocket stream is read-only for match deliveries',
            retryable: false,
          }),
        );
      } catch {
        // Ignore send errors on closing socket.
      }
    });

    if (!options.matchRepository) {
      ws.close(1013, 'Match repository unavailable');
      cleanup();
      return;
    }

    try {
      const exists = await options.matchRepository.getLastSeq(matchId);
      if (exists === null) {
        if (!conn.disconnected) {
          ws.close(1008, 'Unknown match ID');
        }
        cleanup();
        return;
      }

      await runReplayToLive(conn, since, options.matchRepository, metrics, options.replayPageSize);
    } catch (err) {
      options.logger.error('WebSocket replay failed', {
        matchId,
        since,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      if (!conn.disconnected) {
        ws.close(1011, 'Replay failed; reconnect with last received seq');
      }
      cleanup();
    }
  }

  options.server.on('upgrade', handleUpgrade);

  return {
    registry,
    broadcaster,
    metrics,
    async close(): Promise<void> {
      heartbeat.stop();
      options.server.off('upgrade', handleUpgrade);
      for (const conn of registry.getAllConnections()) {
        try {
          conn.socket.close(1001, 'Server shutting down');
        } catch {
          conn.socket.terminate();
        }
        registry.unregister(conn);
      }
      for (const ws of wss.clients) {
        try {
          ws.close(1001, 'Server shutting down');
        } catch {
          ws.terminate();
        }
      }
      const terminateTimer = setTimeout(() => {
        for (const ws of wss.clients) {
          ws.terminate();
        }
      }, 250);
      terminateTimer.unref?.();
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(terminateTimer);
          resolve();
        };
        const safety = setTimeout(finish, 1000);
        safety.unref?.();
        wss.close(() => finish());
      });
    },
  };
}
