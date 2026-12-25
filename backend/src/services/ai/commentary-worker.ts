import crypto from 'node:crypto';
import type { CommentaryReadyWsMessage } from '@krikbuzz/shared';
import type {
  CommentaryRepository,
  CommentaryRow,
} from '../../repositories/commentary.repository.js';
import type { Logger } from '../../utils/logger.js';
import type { CommentaryContext, CommentaryService } from './commentary.service.js';

export interface CommentaryWorkerOptions {
  matchId: string;
  repository: CommentaryRepository;
  service: CommentaryService;
  logger: Logger;
  onCommentaryReady?: (msg: CommentaryReadyWsMessage) => void;
  /** Number of pending balls claimed per model request (1 = reversible single-delivery mode). */
  batchSize?: number;
  /** Max time to wait for a partial batch before flushing immediately. */
  maxWaitMs?: number;
  /** Poll interval for background recovery of backlogs >20 rows. */
  pollIntervalMs?: number;
}

export interface CommentaryWorker {
  start(): void;
  /** Signals that a new committed ball row is pending in PostgreSQL. */
  notifyNewBall(): void;
  /** Executes one bounded drain cycle (exported cleanly for deterministic tests). */
  drainOnce(forceFlush?: boolean): Promise<number>;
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
    totalRuns: row.total_runs,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    boundaryType: row.boundary_type ?? 'none',
    freeHitDelivery: Boolean(row.free_hit_delivery),
  };
}

/**
 * Single bounded asynchronous commentary worker over durable PostgreSQL rows.
 * - Replaces competing live + startup generation paths.
 * - NEVER holds a DB lock across an LLM request.
 * - Uses FOR UPDATE SKIP LOCKED with expiring lease tokens to prevent stale overwrites.
 * - Partitions batches strictly by (match_id, match_cycle_id).
 * - Flushes partial batches once maxWaitMs elapses so low-traffic matches stay snappy.
 * - Recovers arbitrarily large pending backlogs (>20 rows) across bounded ticks.
 */
export function createCommentaryWorker(options: CommentaryWorkerOptions): CommentaryWorker {
  const batchSize = Math.min(Math.max(1, Math.floor(options.batchSize ?? 6)), 12);
  const maxWaitMs = Math.max(200, Math.floor(options.maxWaitMs ?? 3000));
  const pollIntervalMs = Math.max(250, Math.floor(options.pollIntervalMs ?? 1000));

  let running = false;
  let stopped = false;
  let activeDrain: Promise<number> | null = null;
  let pollTimer: NodeJS.Timeout | null = null;
  let flushTimer: NodeJS.Timeout | null = null;
  let pendingSignals = 0;
  let firstSignalAt = 0;
  let consecutiveErrors = 0;

  async function processGroup(rows: CommentaryRow[], leaseToken: string): Promise<number> {
    if (rows.length === 0) return 0;
    const contexts = rows.map(rowToContext);

    const results =
      batchSize === 1 || contexts.length === 1
        ? new Map([[contexts[0]!.seq, await options.service.generateForDelivery(contexts[0]!)]])
        : await options.service.generateForBatch(contexts);

    let persistedCount = 0;
    for (const ctx of contexts) {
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

  async function drainOnce(forceFlush = false): Promise<number> {
    if (stopped) return 0;
    if (activeDrain) return activeDrain;

    const work = (async () => {
      if (
        !forceFlush &&
        pendingSignals > 0 &&
        pendingSignals < batchSize &&
        Date.now() - firstSignalAt < maxWaitMs
      ) {
        return 0;
      }

      pendingSignals = 0;
      firstSignalAt = 0;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }

      const leaseToken = crypto.randomBytes(6).toString('hex');
      const claimed = await options.repository.claimPendingCommentary(
        options.matchId,
        batchSize,
        leaseToken,
      );
      if (claimed.length === 0) {
        consecutiveErrors = 0;
        return 0;
      }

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
        const processed = await drainOnce(true);
        const backoff =
          consecutiveErrors > 0
            ? Math.min(15_000, pollIntervalMs * 2 ** Math.min(consecutiveErrors, 4))
            : processed > 0
              ? Math.min(300, pollIntervalMs) // Keep draining pending backlogs >20 quickly.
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
      // Immediately start recovering any unfinished pending backlog left from prior run.
      schedulePoll(150);
    },

    notifyNewBall(): void {
      if (stopped) return;
      if (pendingSignals === 0) firstSignalAt = Date.now();
      pendingSignals += 1;

      if (pendingSignals >= batchSize) {
        void drainOnce(true);
        return;
      }

      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void drainOnce(true);
        }, maxWaitMs);
        flushTimer.unref?.();
      }
    },

    drainOnce,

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
