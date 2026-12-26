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
  /** Consider simulator stalled when no delivery commits within this duration (default 15s). */
  stallThresholdMs?: number;
  /** Gap threshold above which inter-delivery intervals are counted as degraded (default 3000ms). */
  gapThresholdMs?: number;
}

export interface SimulatorStatusSnapshot {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly tickInFlight: boolean;
  readonly intervalMs: number;
  readonly stallThresholdMs: number;
  readonly stalled: boolean;
  readonly lastAttemptAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastCommittedSeq: number | null;
  readonly lastBallAgeMs: number | null;
  readonly lastGapMs: number | null;
  readonly maxObservedGapMs: number;
  readonly gapsOverThreshold: number;
  readonly gapThresholdMs: number;
  readonly totalTicks: number;
  readonly totalCommitted: number;
  readonly consecutiveFailures: number;
  readonly lastErrorCode: string | null;
  readonly inFlightDurationMs: number | null;
}

export interface MatchSimulatorService {
  start(): void;
  stop(): Promise<void>;
  triggerManual(matchId: string): Promise<SimulatorTickResult>;
  isRunning(): boolean;
  getConsecutiveFailures(): number;
  getStatus(): SimulatorStatusSnapshot;
}

/**
 * Autonomous always-live cricket simulator scheduler.
 * - Prevents overlapping ticks (single in-flight guard).
 * - Accounts for DB execution latency so deliveries stay close to intervalMs.
 * - Applies bounded exponential retry backoff on transient DB failures.
 * - Tracks freshness, gaps over 3000ms, and stalled state without leaking secrets.
 * - Cleans up timers gracefully on SIGTERM/SIGINT.
 */
export function createMatchSimulatorService(
  options: SimulatorServiceOptions,
): MatchSimulatorService {
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const stallThresholdMs = Math.max(options.intervalMs * 3, options.stallThresholdMs ?? 15_000);
  const gapThresholdMs = options.gapThresholdMs ?? 3000;
  let running = false;
  let tickInFlight = false;
  let inFlightStartedAtMs: number | null = null;
  let timer: NodeJS.Timeout | null = null;
  let watchdogTimer: NodeJS.Timeout | null = null;
  let lastStallWarnAtMs = 0;
  let consecutiveFailures = 0;
  let nextDeadlineMs: number | null = null;
  let activeTickPromise: Promise<SimulatorTickResult> | null = null;
  let startedAtMs: number | null = null;
  let lastAttemptAtMs: number | null = null;
  let lastSuccessAtMs: number | null = null;
  let lastCommittedSeq: number | null = null;
  let lastGapMs: number | null = null;
  let maxObservedGapMs = 0;
  let gapsOverThreshold = 0;
  let totalTicks = 0;
  let totalCommitted = 0;
  let lastErrorCode: string | null = null;

  function computeStalled(nowMs: number = Date.now()): boolean {
    if (!running || !options.enabled) return false;
    const referenceMs = lastSuccessAtMs ?? startedAtMs;
    if (referenceMs === null) return false;
    return nowMs - referenceMs > stallThresholdMs;
  }

  function startWatchdog(): void {
    if (watchdogTimer) return;
    const checkEveryMs = Math.min(10_000, Math.max(2000, Math.floor(stallThresholdMs / 2)));
    watchdogTimer = setInterval(() => {
      if (!running) return;
      const nowMs = Date.now();
      if (computeStalled(nowMs) && nowMs - lastStallWarnAtMs >= stallThresholdMs) {
        lastStallWarnAtMs = nowMs;
        options.logger.warn('Simulator freshness degraded; delivery age exceeded threshold', {
          matchId: options.matchId,
          lastCommittedSeq,
          lastBallAgeMs: lastSuccessAtMs !== null ? nowMs - lastSuccessAtMs : null,
          stallThresholdMs,
          tickInFlight,
          inFlightDurationMs: inFlightStartedAtMs !== null ? nowMs - inFlightStartedAtMs : null,
          consecutiveFailures,
          lastErrorCode,
        });
      }
      // If timer was somehow cleared while not in flight, re-arm a single recovery tick safely.
      if (!tickInFlight && !timer) {
        scheduleNext(options.intervalMs);
      }
    }, checkEveryMs);
    watchdogTimer.unref();
  }

  function scheduleNext(delayMs: number): void {
    if (!running) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = null;
        void executeScheduledTick();
      },
      Math.max(50, delayMs),
    );
    timer.unref();
  }

  async function runSingleTick(matchId: string, force: boolean): Promise<SimulatorTickResult> {
    totalTicks += 1;
    lastAttemptAtMs = Date.now();
    try {
      const result = await options.runTick(matchId, {
        force,
        nextIntervalMs: options.intervalMs,
      });
      consecutiveFailures = 0;
      lastErrorCode = null;

      if (result.applied) {
        const committedAtMs = Date.now();
        if (lastSuccessAtMs !== null) {
          const gapMs = Math.max(0, committedAtMs - lastSuccessAtMs);
          lastGapMs = gapMs;
          if (gapMs > maxObservedGapMs) maxObservedGapMs = gapMs;
          if (gapMs > gapThresholdMs) gapsOverThreshold += 1;
        }
        lastSuccessAtMs = committedAtMs;
        totalCommitted += 1;
        if (typeof result.seq === 'number') {
          lastCommittedSeq = result.seq;
        }
        if (options.onCommitted) {
          options.onCommitted(result);
        }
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
      const errCode =
        err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
          ? err.code
          : err instanceof Error
            ? err.name
            : 'UNKNOWN_ERROR';
      lastErrorCode = errCode;
      const backoffMs = Math.min(maxBackoffMs, options.intervalMs * 2 ** consecutiveFailures);
      nextDeadlineMs = performance.now() + backoffMs;

      options.logger.error('Simulator tick failed; applying backoff', {
        matchId,
        force,
        consecutiveFailures,
        backoffMs,
        errorCode: errCode,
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
    inFlightStartedAtMs = Date.now();
    try {
      activeTickPromise = runSingleTick(options.matchId, false);
      await activeTickPromise;
    } catch {
      // Logged and scheduled with exponential backoff inside runSingleTick.
    } finally {
      activeTickPromise = null;
      tickInFlight = false;
      inFlightStartedAtMs = null;
    }
  }

  return {
    start(): void {
      if (running || !options.enabled) return;
      running = true;
      startedAtMs = Date.now();
      nextDeadlineMs = performance.now() + options.intervalMs;
      options.logger.info('Match simulator started', {
        matchId: options.matchId,
        intervalMs: options.intervalMs,
        stallThresholdMs,
      });
      startWatchdog();
      scheduleNext(options.intervalMs);
    },

    async stop(): Promise<void> {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (watchdogTimer) {
        clearInterval(watchdogTimer);
        watchdogTimer = null;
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

    getStatus(): SimulatorStatusSnapshot {
      const nowMs = Date.now();
      return {
        enabled: options.enabled,
        running,
        tickInFlight,
        intervalMs: options.intervalMs,
        stallThresholdMs,
        stalled: computeStalled(nowMs),
        lastAttemptAt: lastAttemptAtMs !== null ? new Date(lastAttemptAtMs).toISOString() : null,
        lastSuccessAt: lastSuccessAtMs !== null ? new Date(lastSuccessAtMs).toISOString() : null,
        lastCommittedSeq,
        lastBallAgeMs: lastSuccessAtMs !== null ? Math.max(0, nowMs - lastSuccessAtMs) : null,
        lastGapMs,
        maxObservedGapMs,
        gapsOverThreshold,
        gapThresholdMs,
        totalTicks,
        totalCommitted,
        consecutiveFailures,
        lastErrorCode,
        inFlightDurationMs:
          inFlightStartedAtMs !== null ? Math.max(0, nowMs - inFlightStartedAtMs) : null,
      };
    },
  };
}
