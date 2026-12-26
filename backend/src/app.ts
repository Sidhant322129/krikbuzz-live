import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import { createHealthRouter, type OperationalStatusProvider } from './routes/health.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createMatchRouter, type SimulateHandler } from './routes/match.routes.js';
import { createPushRouter } from './routes/push.routes.js';
import { createPushRepository, type PushRepository } from './repositories/push.repository.js';
import type { PushService } from './services/push.service.js';
import { createAuthController } from './controllers/auth.controller.js';
import { createAuthService } from './services/auth.service.js';
import { createUserRepository, type UserRepository } from './repositories/user.repository.js';
import { createMatchRepository, type MatchRepository } from './repositories/match.repository.js';
import {
  createScorecardRepository,
  type ScorecardRepository,
} from './repositories/scorecard.repository.js';
import {
  createSnapshotRepository,
  type SnapshotRepository,
} from './repositories/snapshot.repository.js';
import { createChatRepository, type ChatRepository } from './repositories/chat.repository.js';
import {
  createCommentaryRepository,
  type CommentaryRepository,
} from './repositories/commentary.repository.js';
import {
  createPredictionRepository,
  type PredictionRepository,
} from './repositories/prediction.repository.js';
import {
  createSlidingWindowRateLimiter,
  type SlidingWindowRateLimiter,
} from './middleware/chat-rate-limit.js';
import { createAskService, type AskService } from './services/ai/ask.service.js';
import { createSummaryService, type SummaryService } from './services/ai/summary.service.js';
import type { AiProvider } from './services/ai/ai.provider.js';
import type { AiQuotaManager } from './services/ai/ai.quota.js';
import type { ModerationService } from './services/ai/moderation.service.js';
import type { ChatWsMessage } from '@krikbuzz/shared';
import {
  createAuthenticateMiddleware,
  createOptionalAuthenticateMiddleware,
} from './middleware/authenticate.js';
import { createAuthRateLimiter, type AuthRateLimitOptions } from './middleware/auth-rate-limit.js';
import type { PgPool } from './db/pool.js';
import type { TokenConfig } from './utils/token.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { apiNotFoundHandler } from './middleware/not-found.js';
import { createErrorHandler } from './middleware/error-handler.js';
import { createLogger, type Logger } from './utils/logger.js';

export interface CreateAppOptions {
  nodeEnv?: 'development' | 'test' | 'production';
  logger?: Logger;
  frontendDistDir?: string;
  dbPool?: PgPool | null;
  userRepository?: UserRepository | null;
  matchRepository?: MatchRepository | null;
  scorecardRepository?: ScorecardRepository | null;
  snapshotRepository?: SnapshotRepository | null;
  pushRepository?: PushRepository | null;
  pushService?: PushService | null;
  predictionRepository?: PredictionRepository | null;
  chatRepository?: ChatRepository | null;
  commentaryRepository?: CommentaryRepository | null;
  askService?: AskService | null;
  summaryService?: SummaryService | null;
  aiProvider?: AiProvider | null;
  aiQuotaManager?: AiQuotaManager;
  moderationService?: ModerationService | null;
  chatRateLimiter?: SlidingWindowRateLimiter;
  onChatBroadcast?: (message: ChatWsMessage) => void;
  onSimulate?: SimulateHandler;
  tokenConfig?: TokenConfig;
  bcryptSaltRounds?: number;
  authRateLimit?: AuthRateLimitOptions;
  /** Optional bounded operational status provider for GET /api/health/status. */
  operationalStatus?: OperationalStatusProvider;
  /** Optional hook for test suites to register isolated routes (e.g. RBAC/error tests). */
  registerTestRoutes?: (app: Express, deps: { authenticate: RequestHandler }) => void;
}

const DEFAULT_FRONTEND_DIST = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../frontend/dist',
);

export function createApp(options: CreateAppOptions = {}): Express {
  const nodeEnv =
    options.nodeEnv ?? (process.env.NODE_ENV as CreateAppOptions['nodeEnv']) ?? 'development';
  const isProduction = nodeEnv === 'production';
  const logger = options.logger ?? createLogger(isProduction ? 'info' : 'info');
  const frontendDistDir = options.frontendDistDir ?? DEFAULT_FRONTEND_DIST;

  const app = express();

  app.disable('x-powered-by');
  if (isProduction) {
    // Trust strictly one reverse-proxy hop (Render) so rate limiting uses the real client IP
    // without trusting arbitrary spoofed X-Forwarded-For headers.
    app.set('trust proxy', 1);
  }
  app.use(
    helmet({
      contentSecurityPolicy: isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              connectSrc: ["'self'", 'ws:', 'wss:'],
              imgSrc: ["'self'", 'data:'],
              styleSrc: ["'self'", "'unsafe-inline'"],
              scriptSrc: ["'self'"],
            },
          }
        : false,
    }),
  );

  app.use(requestIdMiddleware);

  const requestLogger: RequestHandler = (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      logger.info('HTTP request completed', {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  };
  app.use(requestLogger);

  app.use(express.json({ limit: '100kb' }));

  // Mount API routes
  app.use('/api', createHealthRouter(options.dbPool ?? null, options.operationalStatus));

  const userRepository =
    options.userRepository !== undefined
      ? options.userRepository
      : options.dbPool
        ? createUserRepository(options.dbPool)
        : null;

  const tokenConfig: TokenConfig = options.tokenConfig ?? {
    secret: process.env.JWT_SECRET ?? '',
    expiresIn: process.env.JWT_EXPIRES_IN ?? '24h',
    issuer: process.env.JWT_ISSUER ?? 'krikbuzz-live',
    audience: process.env.JWT_AUDIENCE ?? 'krikbuzz-live-api',
  };

  const authenticate = createAuthenticateMiddleware(userRepository, tokenConfig);
  const optionalAuthenticate = createOptionalAuthenticateMiddleware(userRepository, tokenConfig);
  const authService = createAuthService(userRepository, {
    bcryptSaltRounds: options.bcryptSaltRounds ?? 10,
    token: tokenConfig,
  });
  const authController = createAuthController(authService);
  const authRateLimiter = createAuthRateLimiter(options.authRateLimit);

  app.use('/api/auth', createAuthRouter(authController, authenticate, authRateLimiter));

  const matchRepository =
    options.matchRepository !== undefined
      ? options.matchRepository
      : options.dbPool
        ? createMatchRepository(options.dbPool)
        : null;

  const scorecardRepository =
    options.scorecardRepository !== undefined
      ? options.scorecardRepository
      : options.dbPool
        ? createScorecardRepository(options.dbPool)
        : null;

  const snapshotRepository =
    options.snapshotRepository !== undefined
      ? options.snapshotRepository
      : options.dbPool
        ? createSnapshotRepository(options.dbPool)
        : null;

  const predictionRepository =
    options.predictionRepository !== undefined
      ? options.predictionRepository
      : options.dbPool
        ? createPredictionRepository(options.dbPool)
        : null;

  const chatRepository =
    options.chatRepository !== undefined
      ? options.chatRepository
      : options.dbPool
        ? createChatRepository(options.dbPool)
        : null;

  const commentaryRepository =
    options.commentaryRepository !== undefined
      ? options.commentaryRepository
      : options.dbPool
        ? createCommentaryRepository(options.dbPool)
        : null;

  const askService =
    options.askService !== undefined
      ? options.askService
      : options.dbPool
        ? createAskService({
            pool: options.dbPool,
            provider: options.aiProvider ?? null,
            quotaManager: options.aiQuotaManager,
            logger,
          })
        : null;

  const summaryService =
    options.summaryService !== undefined
      ? options.summaryService
      : options.dbPool
        ? createSummaryService(options.dbPool)
        : null;

  const chatRateLimiter = options.chatRateLimiter ?? createSlidingWindowRateLimiter();

  app.use(
    '/api/matches',
    createMatchRouter(
      matchRepository,
      authenticate,
      options.onSimulate,
      predictionRepository,
      {
        chatRepository,
        moderationService: options.moderationService ?? null,
        rateLimiter: chatRateLimiter,
        onChatBroadcast: options.onChatBroadcast,
      },
      {
        commentaryRepository,
        askService,
        summaryService,
      },
      scorecardRepository,
      optionalAuthenticate,
      snapshotRepository,
    ),
  );

  const pushRepository =
    options.pushRepository !== undefined
      ? options.pushRepository
      : options.dbPool
        ? createPushRepository(options.dbPool)
        : null;

  app.use('/api/push', createPushRouter(pushRepository, options.pushService ?? null, authenticate));

  if (options.registerTestRoutes) {
    options.registerTestRoutes(app, { authenticate });
  }

  // Never serve index.html for missing /api routes
  app.use('/api', apiNotFoundHandler);

  // Reserve /ws path for WebSocket upgrade (handled by attachWebSocketServer on HTTP server)
  app.use('/ws', (_req, res) => {
    res.status(426).json({
      error: 'Upgrade Required: connect with WebSocket protocol on /ws?matchId=<id>&since=<seq>',
    });
  });

  // In production, serve compiled React SPA from single public origin
  const indexHtmlPath = path.join(frontendDistDir, 'index.html');
  if (isProduction && fs.existsSync(indexHtmlPath)) {
    app.use(express.static(frontendDistDir, { index: false }));

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (
        req.path.startsWith('/api/') ||
        req.path === '/api' ||
        req.path.startsWith('/ws') ||
        req.path.startsWith('/assets/') ||
        /\.[a-z0-9]+$/i.test(req.path)
      ) {
        next();
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  app.use(apiNotFoundHandler);
  app.use(createErrorHandler(logger, isProduction));

  return app;
}
