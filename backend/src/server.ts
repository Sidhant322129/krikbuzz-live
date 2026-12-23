import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { closePool, createPool } from './db/pool.js';
import { attachWebSocketServer } from './realtime/websocket-server.js';
import { createRedisRealtimeBridge } from './realtime/redis-bridge.js';
import { createMatchRepository } from './repositories/match.repository.js';
import { createCommentaryRepository } from './repositories/commentary.repository.js';
import { createPushRepository } from './repositories/push.repository.js';
import { createPushService } from './services/push.service.js';
import { AiQuotaManager } from './services/ai/ai.quota.js';
import { createCommentaryService } from './services/ai/commentary.service.js';
import { createSummaryService } from './services/ai/summary.service.js';
import { createGeminiProvider } from './services/ai/gemini.client.js';
import { createModerationService } from './services/ai/moderation.service.js';
import type {
  ChatWsMessage,
  CommentaryReadyWsMessage,
  InningsSummaryReadyWsMessage,
} from '@krikbuzz/shared';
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
        | CommentaryReadyWsMessage
        | InningsSummaryReadyWsMessage,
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
  quotaManager,
});
const commentaryRepository = dbPool ? createCommentaryRepository(dbPool) : null;
const pushRepository = dbPool ? createPushRepository(dbPool) : null;
const pushService = createPushService({
  repository: pushRepository,
  sender: null, // Plug web-push sender once VAPID keys + registry access are configured.
  vapidPublicKey: env.VAPID_PUBLIC_KEY,
  vapidPrivateKey: env.VAPID_PRIVATE_KEY,
  logger,
});
const commentaryService = createCommentaryService({
  provider: geminiProvider,
  quotaManager,
  logger,
  timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
});
const summaryService = dbPool
  ? createSummaryService(dbPool, {
      provider: geminiProvider,
      quotaManager,
      timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
    })
  : null;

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
              // Fire-and-forget B2 wicket push notification — only on committed live wickets.
              if (pushService.enabled && notif.wsMessage.isWicket && commentaryRepository) {
                const ws = notif.wsMessage;
                void (async () => {
                  try {
                    const ids = [ws.strikerId, ws.bowlerId];
                    if (ws.dismissedPlayerId) ids.push(ws.dismissedPlayerId);
                    const names = await commentaryRepository.getPlayerNames(ids);
                    await pushService.dispatchWicket({
                      matchId: ws.matchId,
                      cycleId: ws.cycleId,
                      seq: ws.seq,
                      inningsNumber: ws.inningsNumber,
                      overNumber: ws.overNumber,
                      legalBallCount: ws.legalBallCount,
                      totalRuns: ws.score?.totalRuns ?? 0,
                      wickets: ws.score?.wickets ?? 0,
                      wicketType: ws.wicketType,
                      dismissedPlayerName: ws.dismissedPlayerId
                        ? (names.get(ws.dismissedPlayerId) ?? 'Batter')
                        : (names.get(ws.strikerId) ?? 'Batter'),
                      bowlerName: names.get(ws.bowlerId) ?? 'Bowler',
                    });
                  } catch (err) {
                    logger.warn('Async wicket push failed', {
                      matchId: ws.matchId,
                      seq: ws.seq,
                      error: err instanceof Error ? err.message : 'Unknown error',
                    });
                  }
                })();
              }

              // Fire-and-forget G2 innings summary discovery — never blocks ball stream or changes lastSeq.
              if (summaryService) {
                void summaryService
                  .ensureMissingSummaries(notif.matchId)
                  .then((events) => {
                    for (const ev of events) {
                      broadcastMatchEvent?.(ev);
                    }
                  })
                  .catch((err: unknown) => {
                    logger.warn('Async innings summary check failed', {
                      matchId: notif.matchId,
                      error: err instanceof Error ? err.message : 'Unknown error',
                    });
                  });
              }

              // Fire-and-forget async commentary generation — NEVER blocks simulator or WS ball broadcast!
              if (commentaryRepository) {
                const ws = notif.wsMessage;
                void (async () => {
                  try {
                    const idsToLookup = [ws.strikerId, ws.bowlerId];
                    if (ws.dismissedPlayerId) idsToLookup.push(ws.dismissedPlayerId);
                    const names = await commentaryRepository.getPlayerNames(idsToLookup);
                    const generated = await commentaryService.generateForDelivery({
                      matchId: ws.matchId,
                      cycleId: ws.cycleId,
                      seq: ws.seq,
                      inningsNumber: ws.inningsNumber,
                      overNumber: ws.overNumber,
                      legalBallCount: ws.legalBallCount,
                      batterName: names.get(ws.strikerId) ?? 'Batter',
                      bowlerName: names.get(ws.bowlerId) ?? 'Bowler',
                      dismissedPlayerName: ws.dismissedPlayerId
                        ? (names.get(ws.dismissedPlayerId) ?? null)
                        : null,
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
  summaryService,
  pushRepository,
  pushService,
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

// Optional Redis Pub/Sub bridge for horizontal cross-instance WebSocket fan-out (G1).
// Never blocks startup or crashes if Redis is unset/unavailable.
const redisBridge = await createRedisRealtimeBridge({
  redisUrl: env.REDIS_URL,
  logger,
  onRemoteBall: (msg) => realtimeHub.broadcaster.broadcastBall(msg),
  onRemoteMatchEvent: (msg) => realtimeHub.broadcaster.broadcastMatchEvent(msg),
});

broadcastBall = (msg) => {
  realtimeHub.broadcaster.broadcastBall(msg);
  void redisBridge.publishBall(msg);
};
broadcastMatchEvent = (msg) => {
  realtimeHub.broadcaster.broadcastMatchEvent(msg);
  void redisBridge.publishMatchEvent(msg);
};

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
    redisBridge.close(),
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

  // Recover any unfinished pending commentary jobs left behind by a prior crash/restart.
  if (commentaryRepository) {
    void (async () => {
      try {
        const pendingRows = await commentaryRepository.claimPendingCommentary(
          env.DEMO_MATCH_ID,
          20,
        );
        for (const row of pendingRows) {
          const seq = Number(row.seq);
          const generated = await commentaryService.generateForDelivery({
            matchId: row.match_id,
            cycleId: row.match_cycle_id,
            seq,
            inningsNumber: row.innings_number,
            overNumber: row.over_number,
            legalBallCount: row.legal_ball_count,
            batterName: row.striker_name,
            bowlerName: row.bowler_name,
            batterRuns: row.batter_runs,
            extraRuns: row.extra_runs,
            extraType: row.extra_type,
            totalRuns: row.total_runs,
            isWicket: row.is_wicket,
            wicketType: row.wicket_type,
            boundaryType: row.boundary_type ?? 'none',
            freeHitDelivery: Boolean(row.free_hit_delivery),
          });
          const saved = await commentaryRepository.saveCommentaryBySeq({
            matchId: row.match_id,
            seq,
            text: generated.text,
            status: generated.status,
            source: generated.source,
            modelName: generated.modelName,
            errorCode: generated.errorCode,
          });
          if (saved && broadcastMatchEvent) {
            broadcastMatchEvent({
              type: 'commentary_ready',
              matchId: row.match_id,
              cycleId: row.match_cycle_id,
              seq,
              text: generated.text,
              source: generated.source,
            });
          }
        }
        if (pendingRows.length > 0) {
          logger.info('Recovered pending commentary jobs after startup', {
            matchId: env.DEMO_MATCH_ID,
            count: pendingRows.length,
          });
        }
      } catch (err) {
        logger.warn('Pending commentary startup recovery failed', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    })();
  }
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
