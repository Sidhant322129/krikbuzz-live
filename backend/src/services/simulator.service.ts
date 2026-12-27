import type { Logger } from '../utils/logger.js';

export interface SimulatorTickResult {
  applied: boolean;
  seq?: number;
  reason?: string;
  /** Database-computed remaining wait duration when reason === 'not_due'. */
  retryAfterMs?: number;
  /** Optional safe timing breakdown in milliseconds for diagnostics. */
  leaseWaitMs?: number;
  dbDurationMs?: number;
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
  readonly maxActiveGapMs: number;
  readonly gapsOverThreshold: number;
  readonly activeGapsOverThreshold: number;
  readonly downtimeGaps: number;
  readonly gapThresholdMs: number;
  readonly totalTicks: number;
  readonly totalCommitted: number;
  readonly notDueRetries: number;
  readonly lastLeaseWaitMs: number | null;
  readonly maxLeaseWaitMs: number;
  readonly lastDbMs: number | null;
  readonly p50DbMs: number;
  readonly p95DbMs: number;
  readonly p99DbMs: number;
  readonly maxDbMs: number;
  readonly lastTickDurationMs: number | null;
  readonly p50TickDurationMs: number;
  readonly p95TickDurationMs: number;
  readonly p99TickDurationMs: number;
  readonly maxTickDurationMs: number;
  readonly lastWakeLagMs: number | null;
  readonly p50SchedulingDelayMs: number;
  readonly p95SchedulingDelayMs: number;
  readonly p99SchedulingDelayMs: number;
  readonly maxSchedulingDelayMs: number;
  readonly maxWakeLagMs: number;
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
  let maxActiveGapMs = 0;
  let gapsOverThreshold = 0;
  let activeGapsOverThreshold = 0;
  let downtimeGaps = 0;
  let totalTicks = 0;
  let totalCommitted = 0;
  let notDueRetries = 0;
  let lastLeaseWaitMs: number | null = null;
  let maxLeaseWaitMs = 0;
  let lastDbMs: number | null = null;
  let maxDbMs = 0;
  const MAX_TIMING_SAMPLES = 128;
  const dbSamplesMs: number[] = [];
  let lastTickDurationMs: number | null = null;
  let maxTickDurationMs = 0;
  const tickSamplesMs: number[] = [];
  const wakeLagSamplesMs: number[] = [];
  let expectedWakeAtMs: number | null = null;
  let lastWakeLagMs: number | null = null;
  let maxWakeLagMs = 0;
  let lastErrorCode: string | null = null;

  function computePercentile(samples: readonly number[], percentile: number): number {
    if (samples.length === 0) return 0;
    const sorted = [...samples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * percentile) - 1));
    return sorted[idx]!;
  }

  function pushSample(buf: number[], val: number): void {
    buf.push(val);
    if (buf.length > MAX_TIMING_SAMPLES) buf.shift();
  }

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
    const boundedDelay = Math.max(15, delayMs);
    expectedWakeAtMs = performance.now() + boundedDelay;
    timer = setTimeout(() => {
      timer = null;
      if (expectedWakeAtMs !== null) {
        const lagMs = Math.max(0, Math.round(performance.now() - expectedWakeAtMs));
        lastWakeLagMs = lagMs;
        pushSample(wakeLagSamplesMs, lagMs);
        if (lagMs > maxWakeLagMs) maxWakeLagMs = lagMs;
      }
      void executeScheduledTick();
    }, boundedDelay);
    timer.unref();
  }

  async function runSingleTick(matchId: string, force: boolean): Promise<SimulatorTickResult> {
    totalTicks += 1;
    lastAttemptAtMs = Date.now();
    const tickStart = performance.now();
    try {
      const result = await options.runTick(matchId, {
        force,
        nextIntervalMs: options.intervalMs,
      });
      const tickMs = Math.max(0, Math.round(performance.now() - tickStart));
      lastTickDurationMs = tickMs;
      if (tickMs > maxTickDurationMs) maxTickDurationMs = tickMs;
      pushSample(tickSamplesMs, tickMs);
      if (typeof result.leaseWaitMs === 'number') {
        const lw = Math.max(0, Math.round(result.leaseWaitMs));
        lastLeaseWaitMs = lw;
        if (lw > maxLeaseWaitMs) maxLeaseWaitMs = lw;
      }
      if (typeof result.dbDurationMs === 'number') {
        const db = Math.max(0, Math.round(result.dbDurationMs));
        lastDbMs = db;
        pushSample(dbSamplesMs, db);
        if (db > maxDbMs) maxDbMs = db;
      }
      if (!result.applied && result.reason === 'not_due') {
        notDueRetries += 1;
      }
      consecutiveFailures = 0;
      lastErrorCode = null;

      if (result.applied) {
        const committedAtMs = Date.now();
        if (lastSuccessAtMs !== null) {
          const gapMs = Math.max(0, committedAtMs - lastSuccessAtMs);
          lastGapMs = gapMs;
          if (gapMs > maxObservedGapMs) maxObservedGapMs = gapMs;
          if (gapMs > stallThresholdMs) {
            // Separate infrastructure sleep/restart downtime from active-service jitter.
            downtimeGaps += 1;
            gapsOverThreshold += 1;
          } else {
            if (gapMs > maxActiveGapMs) maxActiveGapMs = gapMs;
            if (gapMs > gapThresholdMs) {
              activeGapsOverThreshold += 1;
              gapsOverThreshold += 1;
            }
          }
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
          // Wait the exact DB-computed remaining duration without adding an artificial 50ms stall.
          const waitMs = Math.max(15, Math.min(options.intervalMs, result.retryAfterMs));
          nextDeadlineMs = now + waitMs;
          scheduleNext(waitMs);
        } else {
          // Deadline-aware scheduling: advance from prior deadline so DB latency does not drift
          // intervals outward. If waking far behind schedule (host sleep/pause), reset to a full
          // interval from now so we never fire catch-up bursts.
          const candidate = (nextDeadlineMs ?? now) + options.intervalMs;
          nextDeadlineMs =
            candidate < now ? now + options.intervalMs : Math.max(now + 50, candidate);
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
        maxActiveGapMs,
        gapsOverThreshold,
        activeGapsOverThreshold,
        downtimeGaps,
        gapThresholdMs,
        totalTicks,
        totalCommitted,
        notDueRetries,
        lastLeaseWaitMs,
        maxLeaseWaitMs,
        lastDbMs,
        p50DbMs: computePercentile(dbSamplesMs, 0.5),
        p95DbMs: computePercentile(dbSamplesMs, 0.95),
        p99DbMs: computePercentile(dbSamplesMs, 0.99),
        maxDbMs,
        lastTickDurationMs,
        p50TickDurationMs: computePercentile(tickSamplesMs, 0.5),
        p95TickDurationMs: computePercentile(tickSamplesMs, 0.95),
        p99TickDurationMs: computePercentile(tickSamplesMs, 0.99),
        maxTickDurationMs,
        lastWakeLagMs,
        p50SchedulingDelayMs: computePercentile(wakeLagSamplesMs, 0.5),
        p95SchedulingDelayMs: computePercentile(wakeLagSamplesMs, 0.95),
        p99SchedulingDelayMs: computePercentile(wakeLagSamplesMs, 0.99),
        maxSchedulingDelayMs: maxWakeLagMs,
        maxWakeLagMs,
        consecutiveFailures,
        lastErrorCode,
        inFlightDurationMs:
          inFlightStartedAtMs !== null ? Math.max(0, nowMs - inFlightStartedAtMs) : null,
      };
    },
  };
}
