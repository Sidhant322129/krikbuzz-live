import type { Logger } from '../utils/logger.js';

export interface SimulatorTickResult {
  applied: boolean;
  seq?: number;
  reason?: string;
  /** Database-computed remaining wait duration when reason === 'not_due'. */
  retryAfterMs?: number;
}

export interface SimulatorServiceOptions {
  enabled: boolean;
  intervalMs: number;
  matchId: string;
  logger: Logger;
  /** Executes a single atomic, locked simulation tick (returns applied: false if another instance won). */
  runTick: (
    matchId: string,
    opts: { force: boolean; nextIntervalMs: number },
  ) => Promise<SimulatorTickResult>;
  /** Optional post-commit hook (used by Phase 3.2 WebSocket broadcaster). */
  onCommitted?: (result: SimulatorTickResult) => void;
  /** Cap exponential backoff on transient failures (default 30s). */
  maxBackoffMs?: number;
}

export interface MatchSimulatorService {
  start(): void;
  stop(): Promise<void>;
  triggerManual(matchId: string): Promise<SimulatorTickResult>;
  isRunning(): boolean;
  getConsecutiveFailures(): number;
}

/**
 * Autonomous always-live cricket simulator scheduler.
 * - Prevents overlapping ticks (single in-flight guard).
 * - Accounts for DB execution latency so deliveries stay close to intervalMs.
 * - Applies bounded exponential retry backoff on transient DB failures.
 * - Cleans up timers gracefully on SIGTERM/SIGINT.
 */
export function createMatchSimulatorService(
  options: SimulatorServiceOptions,
): MatchSimulatorService {
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  let running = false;
  let tickInFlight = false;
  let timer: NodeJS.Timeout | null = null;
  let consecutiveFailures = 0;
  let nextDeadlineMs: number | null = null;
  let activeTickPromise: Promise<SimulatorTickResult> | null = null;

  function scheduleNext(delayMs: number): void {
    if (!running) return;
    timer = setTimeout(
      () => {
        void executeScheduledTick();
      },
      Math.max(50, delayMs),
    );
    timer.unref();
  }

  async function runSingleTick(matchId: string, force: boolean): Promise<SimulatorTickResult> {
    try {
      const result = await options.runTick(matchId, {
        force,
        nextIntervalMs: options.intervalMs,
      });
      consecutiveFailures = 0;

      if (result.applied && options.onCommitted) {
        options.onCommitted(result);
      }

      if (!force) {
        const now = performance.now();
        if (!result.applied && result.reason === 'not_due' && result.retryAfterMs !== undefined) {
          // Wait the exact DB-computed remaining duration instead of skipping a full interval.
          const waitMs = Math.max(50, Math.min(options.intervalMs, result.retryAfterMs));
          nextDeadlineMs = now + waitMs;
          scheduleNext(waitMs);
        } else {
          // Deadline-aware scheduling: advance from prior deadline so DB latency does not drift
          // intervals outward, while clamping to >= now + 50ms so we never burst-fire catch-up balls.
          const candidate = (nextDeadlineMs ?? now) + options.intervalMs;
          nextDeadlineMs = Math.max(now + 50, candidate);
          scheduleNext(nextDeadlineMs - now);
        }
      }
      return result;
    } catch (err) {
      consecutiveFailures += 1;
      const backoffMs = Math.min(maxBackoffMs, options.intervalMs * 2 ** consecutiveFailures);
      nextDeadlineMs = performance.now() + backoffMs;

      options.logger.error('Simulator tick failed; applying backoff', {
        matchId,
        force,
        consecutiveFailures,
        backoffMs,
        error: err instanceof Error ? err.message : 'Unknown error',
      });

      if (!force) {
        scheduleNext(backoffMs);
      }
      throw err;
    }
  }

  async function executeScheduledTick(): Promise<void> {
    if (!running || tickInFlight) {
      return;
    }
    tickInFlight = true;
    try {
      activeTickPromise = runSingleTick(options.matchId, false);
      await activeTickPromise;
    } catch {
      // Logged and scheduled with exponential backoff inside runSingleTick.
    } finally {
      activeTickPromise = null;
      tickInFlight = false;
    }
  }

  return {
    start(): void {
      if (running || !options.enabled) return;
      running = true;
      nextDeadlineMs = performance.now() + options.intervalMs;
      options.logger.info('Match simulator started', {
        matchId: options.matchId,
        intervalMs: options.intervalMs,
      });
      scheduleNext(options.intervalMs);
    },

    async stop(): Promise<void> {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeTickPromise) {
        try {
          await activeTickPromise;
        } catch {
          // Ignore error during shutdown.
        }
      }
      options.logger.info('Match simulator stopped', { matchId: options.matchId });
    },

    async triggerManual(matchId: string): Promise<SimulatorTickResult> {
      return runSingleTick(matchId, true);
    },

    isRunning(): boolean {
      return running;
    },

    getConsecutiveFailures(): number {
      return consecutiveFailures;
    },
  };
}
