import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, History, Radio, Trophy, X } from 'lucide-react';
import type { CatchUpSummaryResponse } from '@krikbuzz/shared';
import type { ReconnectEpisode } from '../hooks/useMatchStream';
import { useAuth } from '../context/AuthContext';

interface WhatDidIMissBannerProps {
  matchId: string;
  episode: ReconnectEpisode | null;
  liveLastSeq: number;
  motionReduced?: boolean;
}

export function WhatDidIMissBanner({
  matchId,
  episode,
  liveLastSeq,
  motionReduced = false,
}: WhatDidIMissBannerProps) {
  const { token, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<CatchUpSummaryResponse | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [showSeqs, setShowSeqs] = useState(false);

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

    const encodedMatchId = encodeURIComponent(matchId);
    const livePath = matchId === 'demo' ? '/' : `/matches/${encodedMatchId}`;
    const isOnOverview =
      location.pathname === '/' ||
      location.pathname === `/matches/${encodedMatchId}` ||
      location.pathname === `/matches/${matchId}`;

    const heroEl = document.getElementById('section-live');
    if (isOnOverview && heroEl) {
      const prefersReduced =
        motionReduced ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (typeof heroEl.scrollIntoView === 'function') {
        heroEl.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
      }
      document.getElementById('live-match-heading')?.focus({ preventScroll: true });
      return;
    }

    navigate(livePath, { state: { focusTarget: 'live' } });
  };

  return (
    <section
      role="region"
      aria-label="What Did I Miss"
      className="kb-animate-enter rounded-[24px] bg-[var(--kb-accent-soft)] p-5 shadow-[var(--kb-shadow-sm)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <History
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--kb-accent-text)]"
            aria-hidden="true"
          />
          <div role="status" aria-live="polite">
            <p className="text-xs font-bold tracking-wider text-[var(--kb-accent-text)] uppercase">
              What Did I Miss?
            </p>
            <p className="mt-0.5 text-sm font-bold text-[var(--kb-text)]">{summary.summaryText}</p>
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

      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-2">
          <dt className="text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">Balls</dt>
          <dd className="kb-num font-mono text-sm font-extrabold text-[var(--kb-text)]">
            {summary.ballsMissed}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-2">
          <dt className="text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">Runs</dt>
          <dd className="kb-num font-mono text-sm font-extrabold text-[var(--kb-text)]">
            {summary.runsScored}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-2">
          <dt className="text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">Wickets</dt>
          <dd className="kb-num font-mono text-sm font-extrabold text-[var(--kb-wicket-text)]">
            {summary.wicketsFallen}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-2">
          <dt className="text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">
            Boundaries
          </dt>
          <dd className="kb-num font-mono text-sm font-extrabold text-[var(--kb-four-text)]">
            {summary.boundaries}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-2">
          <dt className="text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">Sixes</dt>
          <dd className="kb-num font-mono text-sm font-extrabold text-[var(--kb-six-text)]">
            {summary.sixes}
          </dd>
        </div>
      </dl>

      {summary.segments.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {summary.segments.map((seg) => (
            <span
              key={`${seg.cycleId}-${seg.inningsNumber}`}
              className="kb-num rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1 text-[11px] text-[var(--kb-text)]"
            >
              <strong>
                Cycle #{seg.cycleNumber} · Innings {seg.inningsNumber}
              </strong>
              : {seg.ballsMissed}b · {seg.runsScored}r · {seg.wicketsFallen}w
            </span>
          ))}
        </div>
      )}

      {user && summary.settlements.length > 0 && (
        <div className="mt-3 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-3">
          <p className="flex items-center gap-1.5 text-[10px] font-bold text-[var(--kb-accent-text)] uppercase">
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
                <span className="kb-num font-mono font-bold text-[var(--kb-accent-text)]">
                  +{s.awardedPoints} pts
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowSeqs((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-bold text-[var(--kb-accent-text)] hover:underline"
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
            className="kb-press rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={handleReturnToLive}
            className="kb-press inline-flex items-center gap-1.5 rounded-full bg-[var(--kb-accent)] px-3.5 py-1.5 text-xs font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)]"
          >
            <Radio className="h-3 w-3" aria-hidden="true" />
            Return to live{newerLiveBalls > 0 ? ` (+${newerLiveBalls})` : ''}
          </button>
        </div>
      </div>

      {showSeqs && summary.missedDeliverySeqs.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[var(--kb-border)] pt-2">
          {summary.missedDeliverySeqs.map((seq) => (
            <Link
              key={seq}
              to={`/matches/${encodeURIComponent(matchId)}/commentary?seq=${seq}`}
              aria-label={`View delivery #${seq} in commentary`}
              className="kb-num rounded border border-[var(--kb-border)] bg-[var(--kb-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--kb-text)] hover:border-[var(--kb-accent)] hover:text-[var(--kb-accent-text)]"
            >
              #{seq}
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
