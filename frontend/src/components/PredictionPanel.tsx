import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Flame, History, Lock, Sparkles, Target, TrendingUp } from 'lucide-react';
import {
  PREDICTION_BUCKETS,
  type MyPredictionsResponse,
  type OverSettledWsMessage,
  type PredictionBucket,
  type PredictionDistribution,
  type PredictionLockedWsMessage,
} from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { fetchMyPredictions, PredictionApiError, submitPrediction } from '../lib/predictions';

interface PredictionPanelProps {
  matchId: string;
  reconnectCount: number;
  lastPredictionLocked: PredictionLockedWsMessage | null;
  lastOverSettled: OverSettledWsMessage | null;
}

const BUCKET_META: Record<PredictionBucket, { label: string; hint: string; accent: string }> = {
  '0-5': { label: '0–5', hint: 'Quiet over', accent: 'text-[var(--kb-four)]' },
  '6-10': { label: '6–10', hint: 'Par scoring', accent: 'text-[var(--kb-accent)]' },
  '11+': { label: '11+', hint: 'Big over', accent: 'text-[var(--kb-six)]' },
};

function pointsTone(pts: 0 | 3 | 10 | null): string {
  if (pts === 10) return 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]';
  if (pts === 3) return 'bg-[var(--kb-six-soft)] text-[var(--kb-six)]';
  return 'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)]';
}

export function PredictionPanel({
  matchId,
  reconnectCount,
  lastPredictionLocked,
  lastOverSettled,
}: PredictionPanelProps) {
  const { user, token } = useAuth();
  const [data, setData] = useState<MyPredictionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [liveDist, setLiveDist] = useState<PredictionDistribution | null>(null);
  const [lastSettledBanner, setLastSettledBanner] = useState<OverSettledWsMessage | null>(null);

  const loadMine = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setData(null);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchMyPredictions(matchId, token, signal);
        if (signal?.aborted) return;
        setData(res);
        setLiveDist(res.lockedDistribution);
        setError(null);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load predictions');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [matchId, token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadMine(controller.signal);
    return () => controller.abort();
  }, [loadMine, reconnectCount]);

  useEffect(() => {
    if (!lastPredictionLocked) return;
    setLiveDist(lastPredictionLocked.distribution);
    if (token) void loadMine();
  }, [lastPredictionLocked, loadMine, token]);

  useEffect(() => {
    if (!lastOverSettled) return;
    setLastSettledBanner(lastOverSettled);
    if (token) void loadMine();
  }, [lastOverSettled, loadMine, token]);

  const handleSubmit = async (bucket: PredictionBucket) => {
    if (!token || !data?.activeOver || submitting) return;
    const targetOver = data.activeOver.eligibleOverNumber;
    if (targetOver === null) return;

    setSelectedBucket(bucket);
    setSubmitting(true);
    setError(null);
    setFeedback(null);

    try {
      await submitPrediction(matchId, token, {
        innings: data.activeOver.inningsNumber,
        over: targetOver,
        bucket,
      });
      setFeedback(
        `Prediction locked in: ${BUCKET_META[bucket].label} runs for Over ${targetOver + 1}.`,
      );
      await loadMine();
    } catch (err) {
      if (err instanceof PredictionApiError) {
        setError(err.message);
      } else {
        setError('Could not submit prediction. Please retry.');
      }
      await loadMine();
    } finally {
      setSubmitting(false);
    }
  };

  if (!user || !token) {
    return (
      <section
        aria-labelledby="predict-heading"
        className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-[var(--kb-shadow-sm)] sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]">
            <Target className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--kb-accent)]">Over Predictions</p>
            <h2 id="predict-heading" className="mt-0.5 text-base font-bold text-[var(--kb-text)]">
              Predict the Next Over
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--kb-text-muted)]">
              Call <strong className="text-[var(--kb-text)]">0–5</strong>,{' '}
              <strong className="text-[var(--kb-text)]">6–10</strong>, or{' '}
              <strong className="text-[var(--kb-text)]">11+</strong> runs before the first ball.
              Exact hits earn <strong className="text-[var(--kb-accent)]">10 pts</strong>, adjacent
              earn <strong className="text-[var(--kb-six)]">3 pts</strong>.
            </p>
            <Link
              to="/login"
              className="kb-press mt-4 inline-flex h-11 w-full items-center justify-center rounded-lg bg-[var(--kb-accent)] px-4 text-sm font-bold text-[#080D16] hover:bg-[var(--kb-accent-hover)] sm:w-auto"
            >
              Sign in to predict
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const activeOver = data?.activeOver ?? null;
  const eligibleOver = activeOver?.eligibleOverNumber ?? null;
  const activePrediction =
    data?.history.find(
      (p) =>
        p.matchCycleId === data.cycleId &&
        activeOver !== null &&
        p.inningsNumber === activeOver.inningsNumber &&
        p.overNumber === eligibleOver,
    ) ?? null;

  const currentOverPrediction =
    data?.history.find(
      (p) =>
        p.matchCycleId === data.cycleId &&
        activeOver !== null &&
        p.inningsNumber === activeOver.inningsNumber &&
        p.overNumber === activeOver.overNumber,
    ) ?? null;

  const dist = liveDist ?? data?.lockedDistribution ?? null;
  const stats = data?.stats;

  return (
    <section
      aria-labelledby="predict-heading"
      className="flex flex-col gap-4 rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-[var(--kb-shadow-sm)] sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]">
            <Target className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 id="predict-heading" className="text-base font-bold text-[var(--kb-text)]">
              {eligibleOver !== null
                ? `Innings ${activeOver?.inningsNumber ?? 1} · Over ${eligibleOver + 1}`
                : 'Innings Complete — Awaiting Next Over'}
            </h2>
            <p className="text-[11px] text-[var(--kb-text-muted)]">
              Locks on first ball · Exact 10 pts · Adj 3 pts
              <span className="sr-only">
                {' '}
                API uses zero-based over index{eligibleOver !== null ? ` (${eligibleOver})` : ''}.
              </span>
            </p>
          </div>
        </div>

        {activeOver?.locked && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--kb-warning)]/35 bg-[var(--kb-warning-soft)] px-2.5 py-1 text-[10px] font-bold text-[var(--kb-warning)] uppercase">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Over {activeOver.overNumber + 1} Locked
          </span>
        )}
      </div>

      <div aria-live="polite" className="sr-only">
        {feedback ?? error ?? ''}
      </div>

      {lastSettledBanner && (
        <div
          key={`settled-${lastSettledBanner.overNumber}-${lastSettledBanner.inningsNumber}`}
          className="kb-animate-settle flex items-center gap-2 rounded-xl bg-[var(--kb-accent-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--kb-accent)]"
        >
          <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Over {lastSettledBanner.overNumber + 1} settled: {lastSettledBanner.actualRuns} runs (
            {lastSettledBanner.actualBucket})
            {lastSettledBanner.isPartialOver ? ' · partial over' : ''}.
          </span>
        </div>
      )}

      {eligibleOver !== null && !activePrediction && (
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Run buckets">
          {PREDICTION_BUCKETS.map((bucket) => {
            const meta = BUCKET_META[bucket];
            const isPending = submitting && selectedBucket === bucket;
            return (
              <button
                key={bucket}
                type="button"
                disabled={submitting || loading}
                onClick={() => void handleSubmit(bucket)}
                className="kb-press flex min-h-[72px] flex-col items-center justify-center rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] px-2 py-3 text-center hover:border-[var(--kb-accent)] hover:bg-[var(--kb-accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className={`kb-num text-lg font-extrabold ${meta.accent}`}>
                  {isPending ? 'Saving…' : meta.label}
                </span>
                <span className="mt-0.5 text-xs font-medium text-[var(--kb-text-muted)]">
                  {meta.hint}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {activePrediction && (
        <div
          key={`pred-${activePrediction.id}-${activePrediction.status}`}
          className="kb-animate-settle flex items-center justify-between gap-3 rounded-xl bg-[var(--kb-accent-soft)] px-3.5 py-3"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--kb-accent)]" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-[var(--kb-text)]">
                Over {activePrediction.overNumber + 1}: {BUCKET_META[activePrediction.bucket].label}{' '}
                runs
              </p>
              <p className="text-xs text-[var(--kb-text-muted)]">
                {activePrediction.status === 'pending'
                  ? 'Confirmed — awaiting over start to lock.'
                  : activePrediction.status === 'locked'
                    ? 'Locked — pending settlement.'
                    : `Settled — earned ${activePrediction.awardedPoints ?? 0} pts.`}
              </p>
            </div>
          </div>
          <span className="rounded-md bg-[var(--kb-surface)] px-2 py-0.5 text-xs font-bold text-[var(--kb-text)] capitalize">
            {activePrediction.status}
          </span>
        </div>
      )}

      {currentOverPrediction &&
        currentOverPrediction.overNumber !== eligibleOver &&
        currentOverPrediction.status !== 'settled' && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] px-3.5 py-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[var(--kb-text)]">
              <Lock className="h-3.5 w-3.5 text-[var(--kb-warning)]" aria-hidden="true" />
              In play: Over {currentOverPrediction.overNumber + 1} ·{' '}
              {BUCKET_META[currentOverPrediction.bucket].label} runs
            </span>
            <span className="text-[10px] font-bold text-[var(--kb-warning)] uppercase">
              Pending
            </span>
          </div>
        )}

      {feedback && (
        <p className="text-xs font-semibold text-[var(--kb-accent)]" role="status">
          {feedback}
        </p>
      )}
      {error && (
        <p className="text-xs font-semibold text-[var(--kb-danger)]" role="alert">
          {error}
        </p>
      )}

      {dist && dist.total > 0 && (
        <div className="border-t border-[var(--kb-border)] pt-3.5">
          <p className="mb-2 text-xs font-semibold text-[var(--kb-text-muted)]">
            Community Split · Over {dist.overNumber + 1} ({dist.total} locked)
          </p>
          <div className="flex flex-col gap-2">
            {PREDICTION_BUCKETS.map((bucket) => (
              <div key={bucket} className="flex items-center gap-2 text-xs">
                <span className="w-11 font-bold text-[var(--kb-text-secondary)]">
                  {BUCKET_META[bucket].label}
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--kb-surface-muted)]">
                  <div
                    className="kb-bar-fill h-full w-full rounded-full bg-[var(--kb-accent)]"
                    style={{
                      transform: `scaleX(${Math.max(0, Math.min(1, dist.percentages[bucket] / 100))})`,
                    }}
                  />
                </div>
                <span className="kb-num w-10 text-right font-mono text-xs text-[var(--kb-text-muted)]">
                  {dist.percentages[bucket]}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {stats && (
        <div className="grid grid-cols-3 gap-2 border-t border-[var(--kb-border)] pt-3.5 text-center">
          <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] p-2">
            <p className="flex items-center justify-center gap-1 text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">
              <TrendingUp className="h-3 w-3" aria-hidden="true" />
              Acc
            </p>
            <p className="kb-num mt-0.5 text-base font-extrabold text-[var(--kb-text)]">
              {stats.accuracyPercentage}%
            </p>
          </div>
          <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] p-2">
            <p className="flex items-center justify-center gap-1 text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">
              <Flame className="h-3 w-3 text-[var(--kb-six)]" aria-hidden="true" />
              Streak
            </p>
            <p className="kb-num mt-0.5 text-base font-extrabold text-[var(--kb-text)]">
              {stats.currentStreak}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] p-2">
            <p className="text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">Best</p>
            <p className="kb-num mt-0.5 text-base font-extrabold text-[var(--kb-text)]">
              {stats.bestStreak}
            </p>
          </div>
        </div>
      )}

      {data &&
        data.history.length > 0 &&
        (() => {
          const cycleSettled = data.history.filter(
            (p) => p.matchCycleId === data.cycleId && p.status === 'settled',
          );
          const exactCount = cycleSettled.filter((p) => p.awardedPoints === 10).length;
          const adjCount = cycleSettled.filter((p) => p.awardedPoints === 3).length;
          const missCount = cycleSettled.filter((p) => p.awardedPoints === 0).length;
          return (
            <div className="border-t border-[var(--kb-border)] pt-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                  <History className="h-3 w-3" aria-hidden="true" />
                  Recent
                </p>
                {cycleSettled.length > 0 && (
                  <div className="flex items-center gap-1 text-[10px] font-bold">
                    <span className="rounded bg-[var(--kb-accent-soft)] px-1.5 py-0.5 text-[var(--kb-accent)]">
                      {exactCount} Exact
                    </span>
                    <span className="rounded bg-[var(--kb-six-soft)] px-1.5 py-0.5 text-[var(--kb-six)]">
                      {adjCount} Adj
                    </span>
                    <span className="rounded bg-[var(--kb-surface-muted)] px-1.5 py-0.5 text-[var(--kb-text-muted)]">
                      {missCount} Miss
                    </span>
                  </div>
                )}
              </div>
              {cycleSettled.length > 0 && (
                <div
                  className="mb-2 flex items-center gap-1"
                  aria-label="Recent settled prediction outcomes"
                >
                  {cycleSettled.slice(0, 12).map((item) => (
                    <span
                      key={`dot-${item.id}`}
                      title={`I${item.inningsNumber} Ov ${item.overNumber + 1}: +${item.awardedPoints ?? 0} pts`}
                      className={`h-1.5 flex-1 rounded-full ${
                        item.awardedPoints === 10
                          ? 'bg-[var(--kb-accent)]'
                          : item.awardedPoints === 3
                            ? 'bg-[var(--kb-six)]'
                            : 'bg-[var(--kb-border-strong)]'
                      }`}
                    />
                  ))}
                </div>
              )}
              <ul className="flex flex-col gap-1.5">
                {data.history.slice(0, 4).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[var(--kb-surface-elevated)] px-2.5 py-1.5 text-xs"
                  >
                    <span className="kb-num font-medium text-[var(--kb-text-secondary)]">
                      I{item.inningsNumber} · Ov {item.overNumber + 1} ·{' '}
                      <strong className="text-[var(--kb-text)]">
                        {BUCKET_META[item.bucket].label}
                      </strong>
                      {item.actualRuns !== null && (
                        <span className="text-[var(--kb-text-muted)]"> ({item.actualRuns}r)</span>
                      )}
                    </span>
                    <span
                      className={`kb-num rounded-md px-2 py-0.5 text-[11px] font-bold ${
                        item.status === 'settled'
                          ? pointsTone(item.awardedPoints)
                          : 'bg-[var(--kb-surface)] text-[var(--kb-text-muted)]'
                      }`}
                    >
                      {item.status === 'settled' ? `+${item.awardedPoints ?? 0}` : item.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
    </section>
  );
}
