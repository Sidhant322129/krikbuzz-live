import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { closePool, createPool } from './db/pool.js';
import { attachWebSocketServer } from './realtime/websocket-server.js';
import { createMatchRepository } from './repositories/match.repository.js';
import { createCommentaryRepository } from './repositories/commentary.repository.js';
import { AiQuotaManager } from './services/ai/ai.quota.js';
import { createCommentaryService } from './services/ai/commentary.service.js';
import { createGeminiProvider } from './services/ai/gemini.client.js';
import { createModerationService } from './services/ai/moderation.service.js';
import type { ChatWsMessage, CommentaryReadyWsMessage } from '@krikbuzz/shared';
import {
  createDemoSimulatorRunner,
  type CommittedBallNotification,
} from './services/demo-simulator-runner.js';
import { createMatchSimulatorService } from './services/simulator.service.js';
import { createLogger } from './utils/logger.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const dbPool = createPool(env, logger);
const matchRepository = dbPool ? createMatchRepository(dbPool) : null;

let broadcastBall: ((msg: CommittedBallNotification['wsMessage']) => void) | null = null;
let broadcastMatchEvent:
  | ((
      msg:
        | NonNullable<CommittedBallNotification['predictionLocked']>
        | NonNullable<CommittedBallNotification['overSettled']>
        | NonNullable<CommittedBallNotification['leaderboardUpdated']>
        | ChatWsMessage
        | CommentaryReadyWsMessage,
    ) => void)
  | null = null;

const quotaManager = new AiQuotaManager();
const geminiProvider = createGeminiProvider({
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL,
  enabled: env.AI_ENABLED,
});
const moderationService = createModerationService({
  provider: geminiProvider,
  logger,
  timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
  maxRetries: env.AI_MAX_RETRIES,
});
const commentaryRepository = dbPool ? createCommentaryRepository(dbPool) : null;
const commentaryService = createCommentaryService({
  provider: geminiProvider,
  quotaManager,
  logger,
  timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
});

const simulator =
  dbPool && env.SIMULATOR_ENABLED
    ? createMatchSimulatorService({
        enabled: env.SIMULATOR_ENABLED,
        intervalMs: env.SIMULATOR_INTERVAL_MS,
        matchId: env.DEMO_MATCH_ID,
        logger,
        runTick: createDemoSimulatorRunner(dbPool),
        onCommitted: (result) => {
          const notif = result as CommittedBallNotification;
          if (notif.wsMessage && broadcastBall) {
            try {
              broadcastBall(notif.wsMessage);
              if (notif.predictionLocked && broadcastMatchEvent) {
                broadcastMatchEvent(notif.predictionLocked);
              }
              if (notif.overSettled && broadcastMatchEvent) {
                broadcastMatchEvent(notif.overSettled);
              }
              if (notif.leaderboardUpdated && broadcastMatchEvent) {
                broadcastMatchEvent(notif.leaderboardUpdated);
              }
              // Fire-and-forget async commentary generation — NEVER blocks simulator or WS ball broadcast!
              if (commentaryRepository) {
                const ws = notif.wsMessage;
                void (async () => {
                  try {
                    const names = await commentaryRepository.getPlayerNames([
                      ws.strikerId,
                      ws.bowlerId,
                    ]);
                    const generated = await commentaryService.generateForDelivery({
                      matchId: ws.matchId,
                      cycleId: ws.cycleId,
                      seq: ws.seq,
                      inningsNumber: ws.inningsNumber,
                      overNumber: ws.overNumber,
                      legalBallCount: ws.legalBallCount,
                      batterName: names.get(ws.strikerId) ?? 'Batter',
                      bowlerName: names.get(ws.bowlerId) ?? 'Bowler',
                      batterRuns: ws.batterRuns,
                      extraRuns: ws.extraRuns,
                      extraType: ws.extraType,
                      totalRuns: ws.totalRuns,
                      isWicket: ws.isWicket,
                      wicketType: ws.wicketType,
                      boundaryType: ws.boundaryType ?? 'none',
                      freeHitDelivery: Boolean(ws.freeHitDelivery),
                    });
                    const saved = await commentaryRepository.saveCommentaryBySeq({
                      matchId: ws.matchId,
                      seq: ws.seq,
                      text: generated.text,
                      status: generated.status,
                      source: generated.source,
                      modelName: generated.modelName,
                      errorCode: generated.errorCode,
                    });
                    if (saved && broadcastMatchEvent) {
                      broadcastMatchEvent({
                        type: 'commentary_ready',
                        matchId: ws.matchId,
                        cycleId: ws.cycleId,
                        seq: ws.seq,
                        text: generated.text,
                        source: generated.source,
                      });
                    }
                  } catch (err) {
                    logger.warn('Async commentary task failed', {
                      matchId: ws.matchId,
                      seq: ws.seq,
                      error: err instanceof Error ? err.message : 'Unknown error',
                    });
                  }
                })();
              }
            } catch (err) {
              logger.error('Post-commit broadcast failed', {
                matchId: notif.matchId,
                seq: notif.seq,
                error: err instanceof Error ? err.message : 'Unknown error',
              });
            }
          }
        },
      })
    : null;

const app = createApp({
  nodeEnv: env.NODE_ENV,
  logger,
  dbPool,
  matchRepository,
  moderationService,
  aiProvider: geminiProvider,
  aiQuotaManager: quotaManager,
  onChatBroadcast: (msg) => {
    broadcastMatchEvent?.(msg);
  },
  bcryptSaltRounds: env.BCRYPT_SALT_ROUNDS,
  onSimulate: simulator ? (matchId) => simulator.triggerManual(matchId) : undefined,
  tokenConfig: {
    secret: env.JWT_SECRET ?? '',
    expiresIn: env.JWT_EXPIRES_IN,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  },
});

// Single HTTP server serving REST (/api/*), compiled SPA, and native WebSocket (/ws)
const server = http.createServer(app);
const realtimeHub = attachWebSocketServer({
  server,
  matchRepository,
  logger,
});
broadcastBall = (msg) => realtimeHub.broadcaster.broadcastBall(msg);
broadcastMatchEvent = (msg) => realtimeHub.broadcaster.broadcastMatchEvent(msg);

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info('Shutdown signal received, closing server', { signal });

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  const stopAll = Promise.all([
    simulator ? simulator.stop() : Promise.resolve(),
    realtimeHub.close(),
  ]);

  void stopAll.finally(() => {
    server.close((err) => {
      clearTimeout(forceExitTimer);
      if (err) {
        logger.error('Error while closing HTTP server', { error: err.message });
        void closePool(dbPool, logger).finally(() => process.exit(1));
        return;
      }
      logger.info('HTTP server closed cleanly');
      void closePool(dbPool, logger).finally(() => process.exit(0));
    });
  });
}

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    logger.error('Port is already in use; stop the existing process or set PORT', {
      host: env.HOST,
      port: env.PORT,
      code: err.code,
    });
    process.exit(1);
  }
  logger.error('HTTP server failed to start', {
    code: err.code,
    error: err.message,
  });
  process.exit(1);
});

server.listen(env.PORT, env.HOST, () => {
  logger.info('Krikbuzz Live backend listening', {
    env: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    simulatorEnabled: Boolean(simulator),
  });
  simulator?.start();
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
