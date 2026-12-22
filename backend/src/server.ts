import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { closePool, createPool } from './db/pool.js';
import { createDemoSimulatorRunner } from './services/demo-simulator-runner.js';
import { createMatchSimulatorService } from './services/simulator.service.js';
import { createLogger } from './utils/logger.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const dbPool = createPool(env, logger);

const simulator =
  dbPool && env.SIMULATOR_ENABLED
    ? createMatchSimulatorService({
        enabled: env.SIMULATOR_ENABLED,
        intervalMs: env.SIMULATOR_INTERVAL_MS,
        matchId: env.DEMO_MATCH_ID,
        logger,
        runTick: createDemoSimulatorRunner(dbPool),
      })
    : null;

const app = createApp({
  nodeEnv: env.NODE_ENV,
  logger,
  dbPool,
  bcryptSaltRounds: env.BCRYPT_SALT_ROUNDS,
  onSimulate: simulator ? (matchId) => simulator.triggerManual(matchId) : undefined,
  tokenConfig: {
    secret: env.JWT_SECRET ?? '',
    expiresIn: env.JWT_EXPIRES_IN,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  },
});

// Single HTTP server so native WebSocket (ws) can attach on /ws in Phase 3.2
const server = http.createServer(app);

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

  const stopSimulator = simulator ? simulator.stop() : Promise.resolve();
  void stopSimulator.finally(() => {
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
