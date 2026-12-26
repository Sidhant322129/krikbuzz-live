import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Lock, Sparkles } from 'lucide-react';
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
  onStatsChange?: (stats: MyPredictionsResponse['stats'] | null) => void;
}

const BUCKET_META: Record<PredictionBucket, { label: string; hint: string }> = {
  '0-5': { label: '0–5', hint: 'runs' },
  '6-10': { label: '6–10', hint: 'runs' },
  '11+': { label: '11+', hint: 'runs' },
};

function pointsTone(pts: 0 | 3 | 10 | null): string {
  if (pts === 10) return 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]';
  if (pts === 3) return 'bg-[var(--kb-orange-soft)] text-[var(--kb-warning)]';
  return 'bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)]';
}

export function PredictionPanel({
  matchId,
  reconnectCount,
  lastPredictionLocked,
  lastOverSettled,
  onStatsChange,
}: PredictionPanelProps) {
  const { user, token } = useAuth();
  const [data, setData] = useState<MyPredictionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [liveDist, setLiveDist] = useState<PredictionDistribution | null>(null);
  const [lastSettledBanner, setLastSettledBanner] = useState<OverSettledWsMessage | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const loadMine = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setData(null);
        onStatsChange?.(null);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchMyPredictions(matchId, token, signal);
        if (signal?.aborted) return;
        setData(res);
        setLiveDist(res.lockedDistribution);
        onStatsChange?.(res.stats ?? null);
        setError(null);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load predictions');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [matchId, token, onStatsChange],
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
        `Prediction saved: ${BUCKET_META[bucket].label} runs for Over ${targetOver + 1}.`,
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

  // Guest view — shows complete perforated ticket with the three ranges and Sign-in CTA
  if (!user || !token) {
    return (
      <article
        aria-labelledby="predict-heading"
        className="kb-ticket-surface kb-animate-enter kb-card-pad flex flex-col gap-4"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-[0.09em] text-[var(--kb-text-muted)] uppercase">
              Over prediction
            </span>
            <span className="rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-accent-text)]">
              Next over
            </span>
          </div>

          <div>
            <h2
              id="predict-heading"
              className="text-[22px] leading-[1.15] font-bold tracking-[-0.04em] text-[var(--kb-text)]"
            >
              How many runs?
            </h2>
            <p className="mt-1 text-[12px] text-[var(--kb-text-muted)]">
              Choose before the first delivery.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Run buckets preview">
            {PREDICTION_BUCKETS.map((bucket) => {
              const meta = BUCKET_META[bucket];
              const isSelected = selectedBucket === bucket;
              return (
                <button
                  key={bucket}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedBucket(bucket)}
                  className={`kb-press flex flex-col items-center justify-center rounded-[14px] border py-2.5 text-[18px] leading-tight font-bold transition-colors ${
                    isSelected
                      ? 'kb-animate-select border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
                      : 'border-transparent bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] hover:border-[var(--kb-border-strong)]'
                  }`}
                >
                  <span className="kb-num">{meta.label}</span>
                  <small className="mt-0.5 text-[11px] font-normal text-[var(--kb-text-muted)]">
                    {meta.hint}
                  </small>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-[12px] text-[var(--kb-text-muted)]">
            <span>
              Exact &nbsp;<b className="font-bold text-[var(--kb-text)]">+10 pts</b>
            </span>
            <span>
              Adjacent &nbsp;<b className="font-bold text-[var(--kb-text)]">+3 pts</b>
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="kb-ticket-tear" aria-hidden="true" />
          <Link
            to="/login"
            className="kb-press flex h-[44px] w-full items-center justify-center rounded-full bg-[var(--kb-accent)] text-[14px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)]"
          >
            Sign in to predict
          </Link>
        </div>
      </article>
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
  const canPick = isOnline && eligibleOver !== null && !activePrediction;
  const isLockedState = Boolean(activeOver?.locked && !canPick);

  return (
    <article
      aria-labelledby="predict-heading"
      className="kb-ticket-surface kb-animate-enter kb-card-pad flex flex-col gap-4"
    >
      <div className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-[0.09em] text-[var(--kb-text-muted)] uppercase">
            Over prediction
          </span>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
              isLockedState
                ? 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]'
                : 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
            }`}
          >
            {eligibleOver !== null ? `Over ${eligibleOver + 1}` : 'Waiting'}
          </span>
        </div>

        <div>
          <h2
            id="predict-heading"
            className="text-[24px] leading-[1.14] font-bold tracking-[-0.045em] text-[var(--kb-text)]"
          >
            {activePrediction
              ? 'Prediction saved'
              : eligibleOver === null
                ? 'Awaiting next over'
                : 'How many runs?'}
          </h2>
          <p className="mt-1 text-[12px] text-[var(--kb-text-muted)]" aria-live="polite">
            {activePrediction
              ? activePrediction.status === 'pending'
                ? `Over ${activePrediction.overNumber + 1}: ${BUCKET_META[activePrediction.bucket].label} runs confirmed.`
                : activePrediction.status === 'locked'
                  ? 'Locked for this over — awaiting settlement.'
                  : `Settled — earned ${activePrediction.awardedPoints ?? 0} pts.`
              : eligibleOver !== null
                ? `Innings ${activeOver?.inningsNumber ?? 1} · Choose before the first delivery.`
                : 'Innings complete — waiting for the next over.'}
          </p>
        </div>

        {lastSettledBanner && (
          <div
            key={`settled-${lastSettledBanner.overNumber}-${lastSettledBanner.inningsNumber}`}
            className="kb-animate-settle flex items-center gap-2 rounded-[12px] bg-[var(--kb-accent-soft)] px-3 py-2 text-[12px] font-bold text-[var(--kb-accent-text)]"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Over {lastSettledBanner.overNumber + 1}: {lastSettledBanner.actualRuns} runs (
              {lastSettledBanner.actualBucket})
            </span>
          </div>
        )}

        {/* Three bucket buttons */}
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Run buckets">
          {PREDICTION_BUCKETS.map((bucket) => {
            const meta = BUCKET_META[bucket];
            const isPicked = activePrediction
              ? activePrediction.bucket === bucket
              : selectedBucket === bucket;
            const isDisabled = !canPick || submitting || loading;
            return (
              <button
                key={bucket}
                type="button"
                aria-pressed={isPicked}
                disabled={isDisabled}
                onClick={() => setSelectedBucket(bucket)}
                className={`kb-press flex flex-col items-center justify-center rounded-[15px] border py-3 text-[19px] leading-tight font-bold transition-transform hover:-translate-y-0.5 disabled:cursor-default disabled:hover:translate-y-0 ${
                  isPicked
                    ? 'kb-animate-select border-[#07975E] bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
                    : 'border-transparent bg-[var(--kb-surface-elevated)] text-[var(--kb-text)]'
                }`}
              >
                <span className="kb-num">{meta.label}</span>
                <small className="mt-1 text-[11px] font-normal text-[var(--kb-text-muted)]">
                  {meta.hint}
                </small>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[12px] text-[var(--kb-text-muted)]">
          <span>
            Exact &nbsp;<b className="font-bold text-[var(--kb-text)]">+10 pts</b>
          </span>
          <span>
            Adjacent &nbsp;<b className="font-bold text-[var(--kb-text)]">+3 pts</b>
          </span>
        </div>

        {currentOverPrediction &&
          currentOverPrediction.overNumber !== eligibleOver &&
          currentOverPrediction.status !== 'settled' && (
            <div
              key={`locked-${currentOverPrediction.overNumber}`}
              className="kb-animate-settle flex items-center justify-between gap-2 rounded-[12px] bg-[var(--kb-surface-elevated)] px-3 py-2 text-[11px]"
            >
              <span className="flex items-center gap-1.5 font-semibold text-[var(--kb-text)]">
                <Lock className="h-3 w-3 text-[var(--kb-warning)]" aria-hidden="true" />
                In play: Ov {currentOverPrediction.overNumber + 1} ·{' '}
                {BUCKET_META[currentOverPrediction.bucket].label}
              </span>
              <span className="font-bold text-[var(--kb-warning)] uppercase">Locked</span>
            </div>
          )}

        {dist && dist.total > 0 && (
          <div className="border-t border-[var(--kb-border)] pt-2.5">
            <p className="mb-1.5 text-[11px] font-semibold text-[var(--kb-text-muted)]">
              Split · Ov {dist.overNumber + 1} ({dist.total} locked)
            </p>
            <div className="flex flex-col gap-1.5">
              {PREDICTION_BUCKETS.map((bucket) => (
                <div key={bucket} className="flex items-center gap-2 text-[11px]">
                  <span className="w-9 font-bold text-[var(--kb-text-secondary)]">
                    {BUCKET_META[bucket].label}
                  </span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--kb-surface-elevated)]">
                    <div
                      className="kb-bar-fill h-full w-full rounded-full bg-[var(--kb-accent)]"
                      style={{
                        transform: `scaleX(${Math.max(0, Math.min(1, dist.percentages[bucket] / 100))})`,
                      }}
                    />
                  </div>
                  <span className="kb-num w-8 text-right text-[var(--kb-text-muted)]">
                    {dist.percentages[bucket]}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {feedback && (
          <p className="text-[12px] font-semibold text-[var(--kb-accent-text)]" role="status">
            {feedback}
          </p>
        )}
        {error && (
          <p className="text-[12px] font-semibold text-[var(--kb-danger)]" role="alert">
            {error}
          </p>
        )}

        {data && data.history.length > 0 && (
          <ul className="flex flex-col gap-1 border-t border-[var(--kb-border)] pt-2.5 text-[11px]">
            {data.history.slice(0, 2).map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2">
                <span className="kb-num text-[var(--kb-text-secondary)]">
                  Ov {item.overNumber + 1} · <b>{BUCKET_META[item.bucket].label}</b>
                  {item.actualRuns !== null && (
                    <span className="text-[var(--kb-text-muted)]"> ({item.actualRuns}r)</span>
                  )}
                </span>
                <span
                  className={`kb-num rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    item.status === 'settled'
                      ? pointsTone(item.awardedPoints)
                      : 'bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)]'
                  }`}
                >
                  {item.status === 'settled' ? `+${item.awardedPoints ?? 0}` : item.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Perforated bottom CTA */}
      <div className="flex flex-col gap-4">
        <div className="kb-ticket-tear" aria-hidden="true" />
        <button
          type="button"
          disabled={!canPick || submitting || loading}
          onClick={() => void handleSubmit(selectedBucket)}
          className="kb-press flex h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--kb-accent)] text-[14px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] disabled:cursor-default disabled:bg-[#171918] disabled:text-white"
        >
          {submitting ? (
            'Saving…'
          ) : !isOnline ? (
            'Offline — read-only'
          ) : activePrediction ? (
            <>
              Saved <Check className="h-4 w-4" aria-hidden="true" />
            </>
          ) : eligibleOver === null ? (
            'Awaiting next over'
          ) : (
            'Save prediction'
          )}
        </button>
      </div>
    </article>
  );
}
