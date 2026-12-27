import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { closePool, createPool } from './db/pool.js';
import { createRedisSlidingWindowRateLimiter } from './middleware/chat-rate-limit.js';
import { attachWebSocketServer } from './realtime/websocket-server.js';
import { createRedisRealtimeBridge } from './realtime/redis-bridge.js';
import { createMatchRepository } from './repositories/match.repository.js';
import { createCommentaryRepository } from './repositories/commentary.repository.js';
import { createPushRepository } from './repositories/push.repository.js';
import { createPushService } from './services/push.service.js';
import { createOptionalWebPushSender } from './services/web-push-sender.js';
import { createRedisSimulatorLease } from './services/simulator-lease.js';
import { AiQuotaManager } from './services/ai/ai.quota.js';
import { createRedisAiQuotaCoordinator } from './services/ai/ai.quota.redis.js';
import { createCommentaryService } from './services/ai/commentary.service.js';
import { createCommentaryWorker } from './services/ai/commentary-worker.js';
import { createSummaryService } from './services/ai/summary.service.js';
import { createGeminiProvider } from './services/ai/gemini.client.js';
import { createOpenAiCompatibleProvider } from './services/ai/openai-compatible.client.js';
import { createCloudflareProvider } from './services/ai/cloudflare.client.js';
import { createCloudflareNeuronBudget } from './services/ai/cloudflare.budget.js';
import { createRoutedAiProvider } from './services/ai/ai.router.js';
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

const redisPrefix = env.REDIS_KEY_PREFIX;

const aiQuotaCoordinator = await createRedisAiQuotaCoordinator({
  redisUrl: env.REDIS_URL,
  keyPrefix: `${redisPrefix}aiquota:`,
  logger,
});
const quotaManager: AiQuotaManager = aiQuotaCoordinator.local;
const geminiProvider = createGeminiProvider({
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL,
  enabled: env.AI_ENABLED,
});
// Optional disabled-by-default secondary LLM adapter STRICTLY for allowlisted ball-fact commentary.
// Never receives chat messages, user IDs, or Ask questions.
const secondaryCommentaryProvider = env.AI_SECONDARY_ENABLED
  ? createOpenAiCompatibleProvider({
      name: env.AI_SECONDARY_PROVIDER_NAME,
      baseUrl: env.AI_SECONDARY_BASE_URL,
      apiKey: env.AI_SECONDARY_API_KEY,
      model: env.AI_SECONDARY_MODEL,
      enabled: env.AI_ENABLED && env.AI_SECONDARY_ENABLED,
      allowLoopbackHttp: env.NODE_ENV !== 'production',
    })
  : null;
const secondaryQuotaCoordinator = secondaryCommentaryProvider?.isConfigured
  ? await createRedisAiQuotaCoordinator({
      redisUrl: env.REDIS_URL,
      keyPrefix: `${redisPrefix}aiquota:secondary:`,
      config: {
        budgets: {
          moderation: { maxPerMinute: 1, maxPerDay: 1 },
          ask: { maxPerMinute: 1, maxPerDay: 1 },
          summary: { maxPerMinute: 1, maxPerDay: 1 },
          commentary: { maxPerMinute: env.AI_SECONDARY_RPM, maxPerDay: env.AI_SECONDARY_RPD },
        },
        providerCap: { maxPerMinute: env.AI_SECONDARY_RPM, maxPerDay: env.AI_SECONDARY_RPD },
      },
      logger,
    })
  : null;
const cloudflareCommentaryProvider = env.CLOUDFLARE_AI_ENABLED
  ? createCloudflareProvider({
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      apiToken: env.CLOUDFLARE_API_TOKEN,
      model: env.CLOUDFLARE_AI_MODEL,
      enabled: env.AI_ENABLED && env.CLOUDFLARE_AI_ENABLED,
      maxOutputTokens: env.CLOUDFLARE_MAX_OUTPUT_TOKENS,
      inputNeuronsPer1M: env.CLOUDFLARE_INPUT_NEURONS_PER_1M,
      outputNeuronsPer1M: env.CLOUDFLARE_OUTPUT_NEURONS_PER_1M,
    })
  : null;
const cloudflareQuotaCoordinator = cloudflareCommentaryProvider?.isConfigured
  ? await createRedisAiQuotaCoordinator({
      redisUrl: env.REDIS_URL,
      keyPrefix: `${redisPrefix}aiquota:cloudflare:`,
      requireSharedQuota: true,
      config: {
        budgets: {
          moderation: { maxPerMinute: 1, maxPerDay: 1 },
          ask: { maxPerMinute: 1, maxPerDay: 1 },
          summary: { maxPerMinute: 1, maxPerDay: 1 },
          commentary: { maxPerMinute: env.CLOUDFLARE_AI_RPM, maxPerDay: env.CLOUDFLARE_AI_RPD },
        },
        providerCap: { maxPerMinute: env.CLOUDFLARE_AI_RPM, maxPerDay: env.CLOUDFLARE_AI_RPD },
      },
      logger,
    })
  : null;
const cloudflareNeuronBudget = cloudflareCommentaryProvider?.isConfigured
  ? await createCloudflareNeuronBudget({
      maxNeuronsPerDay: env.CLOUDFLARE_MAX_NEURONS_PER_DAY,
      redisUrl: env.REDIS_URL,
      keyPrefix: `${redisPrefix}aiquota:cloudflare:neurons:`,
      logger,
    })
  : null;
const routedCommentaryProvider = createRoutedAiProvider({
  primary: geminiProvider,
  secondary: secondaryCommentaryProvider,
  tertiary: cloudflareCommentaryProvider,
  routingMode: env.AI_ROUTING_MODE,
  workload: 'commentary',
  primaryQuotaManager: quotaManager,
  secondaryQuotaManager: secondaryQuotaCoordinator?.local,
  tertiaryQuotaManager: cloudflareQuotaCoordinator?.local,
  tertiaryNeuronBudget: cloudflareNeuronBudget,
  tertiaryTimeoutMs: env.CLOUDFLARE_AI_TIMEOUT_MS,
  logger,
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
const pushSender = await createOptionalWebPushSender({
  vapidPublicKey: env.VAPID_PUBLIC_KEY,
  vapidPrivateKey: env.VAPID_PRIVATE_KEY,
  vapidSubject: env.VAPID_SUBJECT,
  logger,
});
const pushService = createPushService({
  repository: pushRepository,
  sender: pushSender,
  vapidPublicKey: env.VAPID_PUBLIC_KEY,
  vapidPrivateKey: env.VAPID_PRIVATE_KEY,
  logger,
});
const commentaryService = createCommentaryService({
  provider: routedCommentaryProvider,
  quotaManager,
  logger,
  timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
  maxRetries: Math.min(env.AI_MAX_RETRIES, 1),
  enforceServiceQuota: false, // Per-provider quotas enforced inside routedCommentaryProvider.
});
const summaryService = dbPool
  ? createSummaryService(dbPool, {
      provider: geminiProvider,
      quotaManager,
      timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
    })
  : null;

// Single bounded asynchronous commentary worker over durable PostgreSQL rows.
// Replaces competing live + startup generation paths and batches up to AI_COMMENTARY_BATCH_SIZE.
const commentaryWorker = commentaryRepository
  ? createCommentaryWorker({
      matchId: env.DEMO_MATCH_ID,
      repository: commentaryRepository,
      service: commentaryService,
      logger,
      batchSize: env.AI_COMMENTARY_BATCH_SIZE,
      maxBatchSize: env.AI_COMMENTARY_MAX_BATCH_SIZE,
      maxWaitMs: env.AI_COMMENTARY_BATCH_WAIT_MS,
      pollIntervalMs: env.AI_COMMENTARY_POLL_MS,
      onCommentaryReady: (event) => {
        broadcastMatchEvent?.(event);
      },
    })
  : null;

// Optional Redis-backed shared chat sliding-window limiter (falls back to in-memory when REDIS_URL unset).
const chatRateLimiter = await createRedisSlidingWindowRateLimiter({
  redisUrl: env.REDIS_URL,
  keyPrefix: `${redisPrefix}ratelimit:chat:`,
  logger,
});

// Optional owner-bound Redis leader lease for multi-instance simulator coordination (G1).
// PostgreSQL row locking (SELECT ... FOR UPDATE) + NOW() >= next_delivery_at remain authoritative.
const simulatorLease =
  dbPool && env.SIMULATOR_ENABLED
    ? await createRedisSimulatorLease({
        redisUrl: env.REDIS_URL,
        matchId: env.DEMO_MATCH_ID,
        keyPrefix: redisPrefix,
        autoRenew: true,
        logger,
      })
    : null;

const rawRunTick = dbPool ? createDemoSimulatorRunner(dbPool) : null;

const simulator =
  dbPool && env.SIMULATOR_ENABLED && rawRunTick
    ? createMatchSimulatorService({
        enabled: env.SIMULATOR_ENABLED,
        intervalMs: env.SIMULATOR_INTERVAL_MS,
        stallThresholdMs: env.SIMULATOR_STALL_THRESHOLD_MS,
        matchId: env.DEMO_MATCH_ID,
        logger,
        runTick: async (matchId, opts) => {
          let leaseWaitMs = 0;
          if (!opts.force && simulatorLease && env.REDIS_URL && !simulatorLease.isLeader) {
            const leaseStart = performance.now();
            const active = await simulatorLease.tryAcquire();
            leaseWaitMs = performance.now() - leaseStart;
            if (!active) {
              return {
                applied: false,
                reason: 'standby_leader_lease',
                retryAfterMs: Math.min(env.SIMULATOR_INTERVAL_MS, 1500),
                leaseWaitMs,
              };
            }
          }
          const dbStart = performance.now();
          const result = await rawRunTick(matchId, opts);
          return {
            ...result,
            leaseWaitMs,
            dbDurationMs: performance.now() - dbStart,
          };
        },
        onCommitted: (result) => {
          const notif = result as CommittedBallNotification;
          if (notif.wsMessage && broadcastBall) {
            try {
              const committedFrame = {
                ...notif.wsMessage,
                committedAt: new Date().toISOString(),
              };
              broadcastBall(committedFrame);
              if (notif.predictionLocked && broadcastMatchEvent) {
                broadcastMatchEvent(notif.predictionLocked);
              }
              if (notif.overSettled && broadcastMatchEvent) {
                broadcastMatchEvent(notif.overSettled);
              }
              if (notif.leaderboardUpdated && broadcastMatchEvent) {
                broadcastMatchEvent(notif.leaderboardUpdated);
              }
              // Fire-and-forget B2 wicket push notification — strictly for committed live wickets.
              if (pushService.enabled && committedFrame.isWicket && commentaryRepository) {
                const ws = committedFrame;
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
                      isLive: true,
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

              // Notify single bounded commentary worker — NEVER calls the LLM in this path or inside a DB tx.
              commentaryWorker?.notifyNewBall();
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
  chatRateLimiter,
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
  operationalStatus: {
    getSimulatorStatus: () => simulator?.getStatus() ?? null,
    getRedisConnected: () => redisBridge.isConnected,
    getAiStatus: () => {
      const commentaryMetrics = commentaryWorker?.getMetrics() ?? null;
      const routerTelemetry = routedCommentaryProvider.getTelemetry();
      const cfStats = routerTelemetry.tertiaryStats;
      const cfNeurons = routerTelemetry.cloudflareNeurons;
      return {
        aiEnabled: env.AI_ENABLED,
        routingMode: env.AI_ROUTING_MODE,
        secondaryEnabled: env.AI_SECONDARY_ENABLED,
        secondaryConfigured: Boolean(secondaryCommentaryProvider?.isConfigured),
        cloudflareEnabled: env.CLOUDFLARE_AI_ENABLED,
        cloudflareConfigured: Boolean(cloudflareCommentaryProvider?.isConfigured),
        cloudflareModel: env.CLOUDFLARE_AI_MODEL,
        commentaryBatchSize: env.AI_COMMENTARY_BATCH_SIZE,
        commentaryMaxBatchSize: env.AI_COMMENTARY_MAX_BATCH_SIZE,
        distributedAiQuota: aiQuotaCoordinator.isDistributed,
        actualAiCoveragePct: commentaryMetrics?.aiCoveragePct ?? 0,
        cloudflare: {
          enabled: env.CLOUDFLARE_AI_ENABLED,
          configured: Boolean(cloudflareCommentaryProvider?.isConfigured),
          model: env.CLOUDFLARE_AI_MODEL,
          requests: cfStats?.invocations ?? 0,
          persistedAiLines: commentaryMetrics?.cloudflareGenerated ?? 0,
          distributedRequestQuota: cloudflareQuotaCoordinator?.isDistributed ?? false,
          sharedQuotaUnavailable: Boolean(
            env.REDIS_URL &&
            cloudflareCommentaryProvider?.isConfigured &&
            (!cloudflareQuotaCoordinator?.isDistributed || !cfNeurons?.isDistributed),
          ),
          successes: cfStats?.successes ?? 0,
          failures: cfStats?.failures ?? 0,
          avgLatencyMs:
            cfStats && cfStats.invocations > 0
              ? Math.round(cfStats.totalLatencyMs / cfStats.invocations)
              : 0,
          maxLatencyMs: Math.round(cfStats?.maxLatencyMs ?? 0),
          estimatedNeuronsToday: cfNeurons?.usedToday ?? 0,
          maxNeuronsPerDay: env.CLOUDFLARE_MAX_NEURONS_PER_DAY,
          remainingNeuronsToday: cfNeurons?.remainingToday ?? env.CLOUDFLARE_MAX_NEURONS_PER_DAY,
          distributedNeuronQuota: cfNeurons?.isDistributed ?? false,
          promptTokens: cfNeurons?.promptTokens ?? 0,
          completionTokens: cfNeurons?.completionTokens ?? 0,
          totalTokens: cfNeurons?.totalTokens ?? 0,
          usageReportedResponses: cfNeurons?.usageReportedResponses ?? 0,
          usageEstimatedResponses: cfNeurons?.usageEstimatedResponses ?? 0,
          quotaExhaustions: routerTelemetry.tertiaryQuotaExhaustions,
          neuronExhaustions: routerTelemetry.tertiaryNeuronExhaustions,
        },
        commentary: commentaryMetrics,
        router: routerTelemetry,
      };
    },
  },
});

// Single HTTP server serving REST (/api/*), compiled SPA, and native WebSocket (/ws)
const server = http.createServer(app);
const allowedWsOrigins = env.APP_ORIGIN
  ? env.APP_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  : undefined;

const realtimeHub = attachWebSocketServer({
  server,
  matchRepository,
  logger,
  ...(allowedWsOrigins && allowedWsOrigins.length > 0 ? { allowedOrigins: allowedWsOrigins } : {}),
});

// Optional Redis Pub/Sub bridge for horizontal cross-instance WebSocket fan-out (G1).
// Never blocks startup or crashes if Redis is unset/unavailable.
const redisBridge = await createRedisRealtimeBridge({
  redisUrl: env.REDIS_URL,
  channel: `${redisPrefix}realtime:events`,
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

function withShutdownTimeout(name: string, task: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const t = setTimeout(() => {
      if (!settled) {
        settled = true;
        logger.warn('Graceful shutdown step timed out; continuing', { step: name, timeoutMs: ms });
        resolve();
      }
    }, ms);
    t.unref?.();
    task
      .catch((err) => {
        logger.warn('Graceful shutdown step failed; continuing', {
          step: name,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      })
      .finally(() => {
        if (!settled) {
          settled = true;
          clearTimeout(t);
          resolve();
        }
      });
  });
}

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info('Shutdown signal received, closing server', { signal });

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  // Phase 1: stop active producers before closing shared Redis/lease/WS resources.
  const stopProducers = Promise.allSettled([
    simulator ? withShutdownTimeout('simulator', simulator.stop(), 3000) : Promise.resolve(),
    commentaryWorker
      ? withShutdownTimeout('commentaryWorker', commentaryWorker.stop(), 3000)
      : Promise.resolve(),
  ]);

  void stopProducers
    .then(() => {
      server.closeAllConnections?.();
      return Promise.allSettled([
        simulatorLease
          ? withShutdownTimeout('simulatorLease', simulatorLease.close(), 2000)
          : Promise.resolve(),
        chatRateLimiter.close
          ? withShutdownTimeout('chatRateLimiter', chatRateLimiter.close(), 2000)
          : Promise.resolve(),
        withShutdownTimeout('aiQuotaCoordinator', aiQuotaCoordinator.close(), 2000),
        secondaryQuotaCoordinator
          ? withShutdownTimeout(
              'secondaryQuotaCoordinator',
              secondaryQuotaCoordinator.close(),
              2000,
            )
          : Promise.resolve(),
        cloudflareQuotaCoordinator
          ? withShutdownTimeout(
              'cloudflareQuotaCoordinator',
              cloudflareQuotaCoordinator.close(),
              2000,
            )
          : Promise.resolve(),
        cloudflareNeuronBudget
          ? withShutdownTimeout('cloudflareNeuronBudget', cloudflareNeuronBudget.close(), 2000)
          : Promise.resolve(),
        withShutdownTimeout('redisBridge', redisBridge.close(), 2000),
        withShutdownTimeout('realtimeHub', realtimeHub.close(), 2000),
      ]);
    })
    .finally(() => {
      server.closeAllConnections?.();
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
    commentaryBatchSize: env.AI_COMMENTARY_BATCH_SIZE,
    commentaryBatchWaitMs: env.AI_COMMENTARY_BATCH_WAIT_MS,
    distributedAiQuota: aiQuotaCoordinator.isDistributed,
    pushEnabled: pushService.enabled,
    redisConnected: redisBridge.isConnected,
  });
  simulator?.start();
  commentaryWorker?.start();
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
