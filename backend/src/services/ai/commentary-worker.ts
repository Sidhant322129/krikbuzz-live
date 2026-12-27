import crypto from 'node:crypto';
import type { CommentaryReadyWsMessage } from '@krikbuzz/shared';
import type {
  CommentaryRepository,
  CommentaryRow,
} from '../../repositories/commentary.repository.js';
import type { Logger } from '../../utils/logger.js';
import {
  ALLOWED_COMMENTARY_ERROR_CODES,
  type CommentaryContext,
  type CommentaryService,
} from './commentary.service.js';

export interface CommentaryWorkerOptions {
  matchId: string;
  repository: CommentaryRepository;
  service: CommentaryService;
  logger: Logger;
  onCommentaryReady?: (msg: CommentaryReadyWsMessage) => void;
  /** Number of pending balls claimed per model request (1 = reversible single-delivery mode). */
  batchSize?: number;
  /** Optional adaptive ceiling when durable backlog grows during recovery (default = batchSize, max 12). */
  maxBatchSize?: number;
  /**
   * Maximum time to wait for a partial batch before flushing immediately.
   * Defaults to 16,000ms so 6 deliveries at 2,500ms cadence (12.5s span) form one full batch.
   */
  maxWaitMs?: number;
  /** Poll interval for checking backlog readiness without forcing premature partial flushes. */
  pollIntervalMs?: number;
}

export interface RollingLatencySummary {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface CommentaryWorkerMetrics {
  batchesProcessed: number;
  partialBatchesProcessed: number;
  batchSizes: number[];
  effectiveBatchSize: number;
  adaptiveScaleUps: number;
  /** Actual provider invocation attempts made inside the provider path (including retries). */
  providerRequests: number;
  /** Alias equal to providerRequests (kept for compatibility with existing callers/tests). */
  providerAttempts: number;
  providerSuccesses: number;
  totalClaimed: number;
  totalPersisted: number;
  totalGenerated: number;
  cloudflareGenerated: number;
  totalFallback: number;
  fallbacksAfterProviderSuccess: number;
  fallbacksAfterProviderFailure: number;
  preProviderFallbacks: number;
  fallbackReasons: Record<string, number>;
  pendingDeliveries: number;
  failedDeliveries: number;
  missingCommentary: number;
  quotaRejections: number;
  avgGenerationLatencyMs: number;
  maxGenerationLatencyMs: number;
  avgDeliveryToCommentaryDelayMs: number;
  maxDeliveryToCommentaryDelayMs: number;
  /** Live delivery-to-commentary delay (deliveries <= 60s old when persisted). */
  avgLiveDelayMs: number;
  maxLiveDelayMs: number;
  liveDeliveriesProcessed: number;
  /** Historical recovery delay (deliveries > 60s old when persisted, e.g. post-sleep/restart). */
  avgRecoveryDelayMs: number;
  maxRecoveryDelayMs: number;
  recoveryDeliveriesProcessed: number;
  rolling5mGenLatency: RollingLatencySummary;
  rolling15mGenLatency: RollingLatencySummary;
  rolling5mLiveDelay: RollingLatencySummary;
  rolling15mLiveDelay: RollingLatencySummary;
  /** Current oldest pending delivery age in PostgreSQL (drops back to 0 once backlog drains). */
  currentOldestPendingAgeMs: number;
  /** Lifetime high-water mark of oldest pending age seen by this process. */
  lifetimeMaxBacklogAgeMs: number;
  maxBacklogAgeMs: number;
  aiCoveragePct: number;
  aiCoveragePctPersisted: number;
}

export interface CommentaryWorker {
  start(): void;
  /** Signals that a new committed ball row is pending in PostgreSQL. */
  notifyNewBall(): void;
  /** Executes one bounded drain cycle. When forceFlush=false, respects batchSize & maxWaitMs. */
  drainOnce(forceFlush?: boolean): Promise<number>;
  getMetrics(): CommentaryWorkerMetrics;
  /** Refreshes persisted committed-delivery coverage stats over an explicit window (default 60m). */
  getCoverageReport(windowMinutes?: number): Promise<{
    windowMinutes: number;
    totalCommitted: number;
    generated: number;
    fallback: number;
    pending: number;
    failed: number;
    missing: number;
    aiCoveragePct: number;
  }>;
  stop(): Promise<void>;
}

function rowToContext(row: CommentaryRow): CommentaryContext {
  return {
    matchId: row.match_id,
    cycleId: row.match_cycle_id,
    seq: Number(row.seq),
    inningsNumber: row.innings_number,
    overNumber: row.over_number,
    legalBallCount: row.legal_ball_count,
    batterName: row.striker_name,
    bowlerName: row.bowler_name,
    dismissedPlayerName: row.dismissed_player_name,
    batterRuns: row.batter_runs,
    extraRuns: row.extra_runs,
    extraType: row.extra_type,
    secondaryExtraType: row.secondary_extra_type ?? 'none',
    secondaryExtraRuns: row.secondary_extra_runs ?? 0,
    totalRuns: row.total_runs,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    boundaryType: row.boundary_type ?? 'none',
    freeHitDelivery: Boolean(row.free_hit_delivery),
  };
}

/**
 * Single bounded asynchronous commentary worker over durable PostgreSQL rows.
 * - Separates live batching (respects batchSize + maxWaitMs) from backlog recovery
 *   (drains full batches rapidly whenever pendingCount >= batchSize or oldest age >= maxWaitMs).
 * - NEVER holds a DB lock across an LLM request.
 * - Uses FOR UPDATE SKIP LOCKED with expiring lease tokens to prevent stale overwrites.
 * - Partitions batches strictly by (match_id, match_cycle_id).
 * - Keeps immediate WebSocket score delivery and provisional commentary completely unblocked.
 */
export function createCommentaryWorker(options: CommentaryWorkerOptions): CommentaryWorker {
  const batchSize = Math.min(Math.max(1, Math.floor(options.batchSize ?? 6)), 12);
  const maxBatchSize = Math.min(
    Math.max(batchSize, Math.floor(options.maxBatchSize ?? batchSize)),
    12,
  );
  const maxWaitMs = Math.max(200, Math.floor(options.maxWaitMs ?? 16_000));
  const pollIntervalMs = Math.max(250, Math.floor(options.pollIntervalMs ?? 1000));

  let running = false;
  let stopped = false;
  let activeDrain: Promise<number> | null = null;
  let pollTimer: NodeJS.Timeout | null = null;
  let flushTimer: NodeJS.Timeout | null = null;
  let pendingSignals = 0;
  let firstSignalAt = 0;
  let consecutiveErrors = 0;
  let effectiveBatchSize = batchSize;
  let adaptiveScaleUps = 0;

  let batchesProcessed = 0;
  let partialBatchesProcessed = 0;
  const batchSizes: number[] = [];
  let providerRequests = 0;
  let providerSuccesses = 0;
  let totalClaimed = 0;
  let totalPersisted = 0;
  let totalGenerated = 0;
  let cloudflareGenerated = 0;
  let totalFallback = 0;
  let fallbacksAfterProviderSuccess = 0;
  let fallbacksAfterProviderFailure = 0;
  let preProviderFallbacks = 0;
  const fallbackReasons = new Map<string, number>();
  let pendingDeliveries = 0;
  let failedDeliveries = 0;
  let missingCommentary = 0;
  let quotaRejections = 0;
  const RECOVERY_AGE_THRESHOLD_MS = 60_000;
  const MAX_ROLLING_SAMPLES = 512;
  const FIVE_MIN_MS = 5 * 60_000;
  const FIFTEEN_MIN_MS = 15 * 60_000;
  let genLatencySumMs = 0;
  let genLatencySamples = 0;
  let maxGenLatencyMs = 0;
  let delaySumMs = 0;
  let delaySamples = 0;
  let maxDelayMs = 0;
  let liveDelaySumMs = 0;
  let liveDelaySamples = 0;
  let maxLiveDelayMs = 0;
  let recoveryDelaySumMs = 0;
  let recoveryDelaySamples = 0;
  let maxRecoveryDelayMs = 0;
  let currentOldestPendingAgeMs = 0;
  let maxBacklogAgeMs = 0;
  const genLatencyWindow: Array<{ tsMs: number; valMs: number }> = [];
  const liveDelayWindow: Array<{ tsMs: number; valMs: number }> = [];

  function pushWindowSample(
    buf: Array<{ tsMs: number; valMs: number }>,
    tsMs: number,
    valMs: number,
  ): void {
    buf.push({ tsMs, valMs });
    if (buf.length > MAX_ROLLING_SAMPLES) buf.shift();
    const cutoff = tsMs - FIFTEEN_MIN_MS;
    while (buf.length > 0 && buf[0]!.tsMs < cutoff) buf.shift();
  }

  function summarizeWindow(
    buf: ReadonlyArray<{ tsMs: number; valMs: number }>,
    windowMs: number,
    nowMs: number,
  ): RollingLatencySummary {
    const cutoff = nowMs - windowMs;
    const vals: number[] = [];
    for (const s of buf) {
      if (s.tsMs >= cutoff) vals.push(s.valMs);
    }
    if (vals.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
    vals.sort((a, b) => a - b);
    const pick = (p: number) =>
      vals[Math.min(vals.length - 1, Math.max(0, Math.ceil(vals.length * p) - 1))]!;
    return {
      count: vals.length,
      p50: Math.round(pick(0.5)),
      p95: Math.round(pick(0.95)),
      p99: Math.round(pick(0.99)),
      max: Math.round(vals[vals.length - 1]!),
    };
  }

  async function processGroup(rows: CommentaryRow[], leaseToken: string): Promise<number> {
    if (rows.length === 0) return 0;
    const contexts = rows.map(rowToContext);
    batchesProcessed += 1;
    if (rows.length < batchSize) partialBatchesProcessed += 1;
    batchSizes.push(rows.length);
    if (batchSizes.length > 200) batchSizes.shift();

    const results =
      batchSize === 1 || contexts.length === 1
        ? new Map([[contexts[0]!.seq, await options.service.generateForDelivery(contexts[0]!)]])
        : await options.service.generateForBatch(contexts);

    // Count provider invocations, successes, quota rejections, and latency ONCE per service call
    // (never before provider-configured / quota / circuit checks, and never multiplied by batch size).
    const firstResult = results.get(contexts[0]!.seq);
    if (firstResult) {
      const attempts = Math.max(0, firstResult.providerAttempts ?? 0);
      providerRequests += attempts;
      if (firstResult.providerSucceeded && attempts > 0) {
        providerSuccesses += 1;
      }
      if (firstResult.quotaRejected) {
        quotaRejections += 1;
      }
      if (attempts > 0 && typeof firstResult.providerLatencyMs === 'number') {
        const lat = Math.max(0, firstResult.providerLatencyMs);
        genLatencySumMs += lat;
        genLatencySamples += 1;
        if (lat > maxGenLatencyMs) maxGenLatencyMs = lat;
        pushWindowSample(genLatencyWindow, Date.now(), lat);
      }
    }

    const nowMs = Date.now();
    let persistedCount = 0;
    for (let i = 0; i < contexts.length; i++) {
      const ctx = contexts[i]!;
      const row = rows[i]!;
      const generated = results.get(ctx.seq);
      if (!generated) continue;
      const saved = await options.repository.saveCommentaryBySeq({
        matchId: ctx.matchId,
        seq: ctx.seq,
        text: generated.text,
        status: generated.status,
        source: generated.source,
        modelName: generated.modelName,
        errorCode: generated.errorCode,
        expectedClaimToken: leaseToken,
      });
      if (saved) {
        persistedCount += 1;
        totalPersisted += 1;
        if (generated.source === 'ai') {
          totalGenerated += 1;
          if (generated.modelName?.startsWith('cloudflare:')) cloudflareGenerated += 1;
        } else {
          totalFallback += 1;
          if (generated.providerSucceeded) fallbacksAfterProviderSuccess += 1;
          else if ((generated.providerAttempts ?? 0) > 0) fallbacksAfterProviderFailure += 1;
          else preProviderFallbacks += 1;
          const safeCode =
            generated.errorCode && ALLOWED_COMMENTARY_ERROR_CODES.has(generated.errorCode)
              ? generated.errorCode
              : 'other';
          fallbackReasons.set(safeCode, (fallbackReasons.get(safeCode) ?? 0) + 1);
        }
        const bowledMs =
          row.bowled_at instanceof Date
            ? row.bowled_at.getTime()
            : Date.parse(String(row.bowled_at));
        if (Number.isFinite(bowledMs)) {
          const delay = Math.max(0, nowMs - bowledMs);
          delaySumMs += delay;
          delaySamples += 1;
          if (delay > maxDelayMs) maxDelayMs = delay;
          if (delay > RECOVERY_AGE_THRESHOLD_MS) {
            recoveryDelaySumMs += delay;
            recoveryDelaySamples += 1;
            if (delay > maxRecoveryDelayMs) maxRecoveryDelayMs = delay;
          } else {
            liveDelaySumMs += delay;
            liveDelaySamples += 1;
            if (delay > maxLiveDelayMs) maxLiveDelayMs = delay;
            pushWindowSample(liveDelayWindow, nowMs, delay);
          }
        }
        options.onCommentaryReady?.({
          type: 'commentary_ready',
          matchId: ctx.matchId,
          cycleId: ctx.cycleId,
          seq: ctx.seq,
          text: generated.text,
          source: generated.source,
        });
      }
    }
    return persistedCount;
  }

  async function isReadyToDrain(forceFlush: boolean): Promise<boolean> {
    if (forceFlush || batchSize === 1) return true;

    const now = Date.now();
    // Fast path: enough live signals accumulated to fill a full batch.
    if (pendingSignals >= batchSize) return true;

    // Fast path: local partial-batch wait timer expired.
    if (pendingSignals > 0 && now - firstSignalAt >= maxWaitMs) return true;

    // Durable DB backlog check (handles startup recovery & missed signals across restarts
    // WITHOUT forcing premature partial drains on active live matches!).
    if (options.repository.getPendingBacklogState) {
      const backlog = await options.repository.getPendingBacklogState(options.matchId);
      pendingDeliveries = backlog.pendingCount;
      currentOldestPendingAgeMs = backlog.pendingCount > 0 ? backlog.oldestPendingAgeMs : 0;
      if (backlog.oldestPendingAgeMs > maxBacklogAgeMs) {
        maxBacklogAgeMs = backlog.oldestPendingAgeMs;
      }
      if (backlog.pendingCount >= batchSize * 2 && maxBatchSize > batchSize) {
        effectiveBatchSize = Math.min(maxBatchSize, backlog.pendingCount);
        adaptiveScaleUps += 1;
      } else {
        effectiveBatchSize = batchSize;
      }
      if (backlog.pendingCount >= batchSize) return true;
      if (backlog.pendingCount > 0 && backlog.oldestPendingAgeMs >= maxWaitMs) return true;
      return false;
    }

    // Fallback when a minimal repository stub omits getPendingBacklogState:
    // never flush a partial live batch before maxWaitMs elapses.
    return false;
  }

  async function drainOnce(forceFlush = false): Promise<number> {
    if (stopped) return 0;
    if (activeDrain) return activeDrain;

    const work = (async () => {
      const ready = await isReadyToDrain(forceFlush);
      if (!ready) {
        return 0;
      }

      pendingSignals = 0;
      firstSignalAt = 0;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }

      const leaseToken = crypto.randomBytes(6).toString('hex');
      const claimLimit = forceFlush ? batchSize : effectiveBatchSize;
      const prioritizeLive = !forceFlush && currentOldestPendingAgeMs > RECOVERY_AGE_THRESHOLD_MS;
      const claimed = await options.repository.claimPendingCommentary(
        options.matchId,
        claimLimit,
        leaseToken,
        prioritizeLive ? { liveFirst: true } : undefined,
      );
      if (claimed.length === 0) {
        consecutiveErrors = 0;
        return 0;
      }

      totalClaimed += claimed.length;

      // Partition strictly by (match_id, match_cycle_id) so rollover cycles never mix in one batch.
      const groups = new Map<string, CommentaryRow[]>();
      for (const row of claimed) {
        const key = `${row.match_id}:${row.match_cycle_id}`;
        const list = groups.get(key) ?? [];
        list.push(row);
        groups.set(key, list);
      }

      let totalSaved = 0;
      for (const groupRows of groups.values()) {
        totalSaved += await processGroup(groupRows, leaseToken);
      }

      consecutiveErrors = 0;
      return totalSaved;
    })();

    activeDrain = work;
    try {
      return await work;
    } catch (err) {
      consecutiveErrors += 1;
      options.logger.warn('Commentary worker tick failed; will retry with backoff', {
        matchId: options.matchId,
        consecutiveErrors,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      return 0;
    } finally {
      activeDrain = null;
    }
  }

  function schedulePoll(delayMs: number): void {
    if (stopped || !running) return;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void (async () => {
        // NEVER pass forceFlush=true from the background poll loop — that bypasses batching!
        const processed = await drainOnce(false);
        const backoff =
          consecutiveErrors > 0
            ? Math.min(15_000, pollIntervalMs * 2 ** Math.min(consecutiveErrors, 4))
            : processed >= batchSize
              ? Math.min(300, pollIntervalMs) // Keep draining full recovery batches (>20 rows) quickly.
              : pollIntervalMs;
        schedulePoll(backoff);
      })();
    }, delayMs);
    pollTimer.unref?.();
  }

  return {
    start(): void {
      if (running || stopped) return;
      running = true;
      // Check immediately for any durable backlog >= batchSize or older than maxWaitMs.
      schedulePoll(150);
    },

    notifyNewBall(): void {
      if (stopped) return;
      if (pendingSignals === 0) firstSignalAt = Date.now();
      pendingSignals += 1;

      if (batchSize === 1 || pendingSignals >= batchSize) {
        void drainOnce(false);
        return;
      }

      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void drainOnce(false);
        }, maxWaitMs);
        flushTimer.unref?.();
      }
    },

    drainOnce,

    getMetrics(): CommentaryWorkerMetrics {
      const denom =
        totalGenerated + totalFallback + failedDeliveries + pendingDeliveries + missingCommentary;
      const persistedDenom = totalGenerated + totalFallback;
      const reasonCounts: Record<string, number> = {};
      for (const [code, count] of [...fallbackReasons.entries()].sort((a, b) => b[1] - a[1])) {
        reasonCounts[code] = count;
      }
      return {
        batchesProcessed,
        partialBatchesProcessed,
        batchSizes: [...batchSizes],
        effectiveBatchSize,
        adaptiveScaleUps,
        providerRequests,
        providerAttempts: providerRequests,
        providerSuccesses,
        totalClaimed,
        totalPersisted,
        totalGenerated,
        cloudflareGenerated,
        totalFallback,
        fallbacksAfterProviderSuccess,
        fallbacksAfterProviderFailure,
        preProviderFallbacks,
        fallbackReasons: reasonCounts,
        pendingDeliveries,
        failedDeliveries,
        missingCommentary,
        quotaRejections,
        avgGenerationLatencyMs:
          genLatencySamples > 0 ? Math.round(genLatencySumMs / genLatencySamples) : 0,
        maxGenerationLatencyMs: Math.round(maxGenLatencyMs),
        avgDeliveryToCommentaryDelayMs:
          delaySamples > 0 ? Math.round(delaySumMs / delaySamples) : 0,
        maxDeliveryToCommentaryDelayMs: Math.round(maxDelayMs),
        avgLiveDelayMs: liveDelaySamples > 0 ? Math.round(liveDelaySumMs / liveDelaySamples) : 0,
        maxLiveDelayMs: Math.round(maxLiveDelayMs),
        liveDeliveriesProcessed: liveDelaySamples,
        avgRecoveryDelayMs:
          recoveryDelaySamples > 0 ? Math.round(recoveryDelaySumMs / recoveryDelaySamples) : 0,
        maxRecoveryDelayMs: Math.round(maxRecoveryDelayMs),
        recoveryDeliveriesProcessed: recoveryDelaySamples,
        rolling5mGenLatency: summarizeWindow(genLatencyWindow, FIVE_MIN_MS, Date.now()),
        rolling15mGenLatency: summarizeWindow(genLatencyWindow, FIFTEEN_MIN_MS, Date.now()),
        rolling5mLiveDelay: summarizeWindow(liveDelayWindow, FIVE_MIN_MS, Date.now()),
        rolling15mLiveDelay: summarizeWindow(liveDelayWindow, FIFTEEN_MIN_MS, Date.now()),
        currentOldestPendingAgeMs: Math.round(currentOldestPendingAgeMs),
        lifetimeMaxBacklogAgeMs: Math.round(maxBacklogAgeMs),
        maxBacklogAgeMs: Math.round(maxBacklogAgeMs),
        aiCoveragePct: denom > 0 ? Number(((totalGenerated * 100) / denom).toFixed(2)) : 0,
        aiCoveragePctPersisted:
          persistedDenom > 0 ? Number(((totalGenerated * 100) / persistedDenom).toFixed(2)) : 0,
      };
    },

    async getCoverageReport(windowMinutes = 60) {
      if (options.repository.getCommittedCoverageWindow) {
        const w = await options.repository.getCommittedCoverageWindow(
          options.matchId,
          windowMinutes,
        );
        pendingDeliveries = w.pending;
        failedDeliveries = w.failed;
        missingCommentary = w.missing;
        return w;
      }
      const stats = await options.repository.getCommentaryCoverageStats(options.matchId);
      pendingDeliveries = stats.pending;
      failedDeliveries = stats.failed;
      missingCommentary = stats.missing;
      return {
        windowMinutes,
        totalCommitted: stats.total,
        generated: stats.generated,
        fallback: stats.fallback,
        pending: stats.pending,
        failed: stats.failed,
        missing: stats.missing,
        aiCoveragePct: stats.aiCoveragePct,
      };
    },

    async stop(): Promise<void> {
      stopped = true;
      running = false;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (activeDrain) {
        await Promise.allSettled([activeDrain]);
      }
    },
  };
}
