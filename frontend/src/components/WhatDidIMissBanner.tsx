import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, History, Radio, Trophy, X } from 'lucide-react';
import type { CatchUpSummaryResponse } from '@krikbuzz/shared';
import type { ReconnectEpisode } from '../hooks/useMatchStream';
import { useAuth } from '../context/AuthContext';

interface WhatDidIMissBannerProps {
  matchId: string;
  episode: ReconnectEpisode | null;
  liveLastSeq: number;
}

export function WhatDidIMissBanner({ matchId, episode, liveLastSeq }: WhatDidIMissBannerProps) {
  const { token, user } = useAuth();
  const [summary, setSummary] = useState<CatchUpSummaryResponse | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [showSeqs, setShowSeqs] = useState(false);

  // Clear private settlements immediately on logout so another session never sees them.
  useEffect(() => {
    if (!user) {
      setSummary((prev) =>
        prev && prev.settlements.length > 0 ? { ...prev, settlements: [] } : prev,
      );
    }
  }, [user]);

  useEffect(() => {
    if (!episode) return;
    if (dismissedId === episode.id) return;
    if (episode.toSeq <= episode.fromSeq) return;

    const controller = new AbortController();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const url = `/api/matches/${encodeURIComponent(matchId)}/catch-up?since=${episode.fromSeq}&through=${episode.toSeq}`;
    fetch(url, {
      headers,
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as CatchUpSummaryResponse;
        if (controller.signal.aborted) return;
        if (data.ballsMissed > 0) {
          setSummary(data);
        } else {
          setSummary(null);
        }
      })
      .catch(() => {
        // Non-blocking catch-up summary; live stream continues unaffected.
      });

    return () => controller.abort();
  }, [matchId, episode, dismissedId, token]);

  if (!episode || !summary || dismissedId === episode.id || summary.ballsMissed === 0) {
    return null;
  }

  const newerLiveBalls = Math.max(0, liveLastSeq - summary.toSeq);

  const handleDismiss = () => {
    setDismissedId(episode.id);
    setShowSeqs(false);
  };

  const handleReturnToLive = () => {
    setDismissedId(episode.id);
    setShowSeqs(false);
    document.getElementById('section-live')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <section
      role="region"
      aria-label="What Did I Miss"
      className="rounded-2xl border border-[var(--kb-accent)]/40 bg-[var(--kb-accent-soft)] p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <History className="mt-0.5 h-4 w-4 shrink-0 text-[var(--kb-accent)]" aria-hidden="true" />
          <div role="status" aria-live="polite">
            <p className="text-xs font-bold tracking-wide text-[var(--kb-accent)] uppercase">
              What Did I Miss? · seq #{summary.fromSeq + 1}–#{summary.toSeq}
            </p>
            <p className="mt-0.5 text-sm font-semibold text-[var(--kb-text)]">
              {summary.summaryText}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss catch-up summary"
          className="rounded-lg p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Deterministic counters */}
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">Balls</dt>
          <dd className="font-mono text-sm font-bold text-[var(--kb-text)]">
            {summary.ballsMissed}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">Runs</dt>
          <dd className="font-mono text-sm font-bold text-[var(--kb-text)]">
            {summary.runsScored}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
            Wickets
          </dt>
          <dd className="font-mono text-sm font-bold text-[var(--kb-danger)]">
            {summary.wicketsFallen}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
            Boundaries
          </dt>
          <dd className="font-mono text-sm font-bold text-[var(--kb-text)]">
            {summary.boundaries}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">Sixes</dt>
          <dd className="font-mono text-sm font-bold text-[var(--kb-accent)]">{summary.sixes}</dd>
        </div>
      </dl>

      {/* Split by cycle / innings when range crosses a boundary */}
      {summary.segments.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {summary.segments.map((seg) => (
            <span
              key={`${seg.cycleId}-${seg.inningsNumber}`}
              className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1 text-[11px] text-[var(--kb-text)]"
            >
              <strong>
                Cycle #{seg.cycleNumber} · Innings {seg.inningsNumber}
              </strong>
              : {seg.ballsMissed}b · {seg.runsScored}r · {seg.wicketsFallen}w
            </span>
          ))}
        </div>
      )}

      {/* Authenticated fan's own verified prediction settlements only */}
      {user && summary.settlements.length > 0 && (
        <div className="mt-3 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--kb-accent)] uppercase">
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
            Your Prediction Settlements
          </p>
          <ul className="mt-1.5 space-y-1 text-xs text-[var(--kb-text)]">
            {summary.settlements.map((s) => (
              <li key={s.predictionId} className="flex items-center justify-between gap-2">
                <span>
                  I{s.inningsNumber} · Over {s.overNumber + 1} (picked {s.bucket}, actual{' '}
                  {s.actualRuns})
                </span>
                <span className="font-mono font-bold text-[var(--kb-accent)]">
                  +{s.awardedPoints} pts
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Controls & exact missed delivery links */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowSeqs((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--kb-accent)] hover:underline"
        >
          {showSeqs ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {showSeqs ? 'Hide' : 'View'} missed deliveries ({summary.missedDeliverySeqs.length})
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={handleReturnToLive}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--kb-accent)] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90"
          >
            <Radio className="h-3 w-3" aria-hidden="true" />
            Return to live{newerLiveBalls > 0 ? ` (+${newerLiveBalls} new)` : ''}
          </button>
        </div>
      </div>

      {showSeqs && summary.missedDeliverySeqs.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[var(--kb-border)] pt-2">
          {summary.missedDeliverySeqs.map((seq) => (
            <a
              key={seq}
              href="#section-scorecard"
              className="rounded border border-[var(--kb-border)] bg-[var(--kb-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--kb-text)] hover:border-[var(--kb-accent)]"
            >
              #{seq}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
