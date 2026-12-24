import { useEffect } from 'react';
import { Outlet, useLocation, useParams } from 'react-router-dom';
import { AlertTriangle, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { useCallback, useState } from 'react';
import { fetchApiHealth } from '../lib/health';
import { MatchSessionProvider, useMatchSession } from '../context/MatchSessionContext';
import { WhatDidIMissBanner } from './WhatDidIMissBanner';
import { ScoreboardSkeleton } from './Skeletons';

const ROUTE_TITLES: Record<string, string> = {
  scorecard: 'Full Scorecard',
  commentary: 'Ball-by-Ball Commentary',
  analytics: 'Match Analytics',
  predictions: 'Over Predictions',
  leaderboard: 'Live Leaderboard',
  chat: 'Fan Chat',
  ask: 'Ask the Match AI',
};

function MatchOutletContent() {
  const {
    matchId,
    snapshot,
    loadError,
    offlineSyncedAt,
    stream,
    currentSeq,
    cleanTitle,
    totalRuns,
    wickets,
  } = useMatchSession();
  const location = useLocation();

  // Dynamic page titles & scroll restoration on page switch
  useEffect(() => {
    const seg = location.pathname.split('/').pop() ?? '';
    const section = ROUTE_TITLES[seg];
    if (snapshot) {
      document.title = section
        ? `${section} · ${totalRuns}/${wickets} — Krikbuzz Live`
        : `${cleanTitle} ${totalRuns}/${wickets} — Krikbuzz Live`;
    } else {
      document.title = section
        ? `${section} — Krikbuzz Live`
        : 'Krikbuzz Live — Real-Time Cricket Match Centre';
    }
  }, [location.pathname, snapshot, totalRuns, wickets, cleanTitle]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  if (loadError) {
    return (
      <section className="kb-card kb-animate-enter p-6">
        <div className="flex items-start gap-3 text-sm text-[var(--kb-text)]">
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-[var(--kb-danger)]" aria-hidden="true" />
          <div>
            <p className="font-bold text-[var(--kb-danger)]">Scorecard Unavailable</p>
            <p className="mt-1 text-xs text-[var(--kb-text-muted)]">{loadError}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!snapshot) {
    return <ScoreboardSkeleton />;
  }

  return (
    <div className="flex flex-col gap-4">
      <WhatDidIMissBanner
        matchId={matchId}
        episode={stream.reconnectEpisode}
        liveLastSeq={currentSeq}
      />

      {offlineSyncedAt && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[18px] bg-[var(--kb-warning-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--kb-warning)]"
        >
          <span className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Offline — showing cached scorecard snapshot
          </span>
          <span className="kb-num font-mono text-xs">
            Synced {new Date(offlineSyncedAt).toLocaleTimeString()}
          </span>
        </div>
      )}

      <div key={location.pathname} className="kb-animate-tab">
        <Outlet />
      </div>
    </div>
  );
}

/**
 * Persistent Match Layout mounted ABOVE all nested match routes.
 * Checks API health once and keeps a SINGLE MatchSessionProvider (and single
 * WebSocket connection!) alive across Live, Scorecard, Commentary, Analytics,
 * Predictions, Leaderboard, Chat, and Ask AI navigation.
 */
export function MatchLayout() {
  const params = useParams<{ matchId?: string }>();
  const matchId = params.matchId ?? 'demo';
  const [health, setHealth] = useState<
    { status: 'loading' } | { status: 'connected' } | { status: 'error'; message: string }
  >({ status: 'loading' });

  const checkHealth = useCallback(async (signal?: AbortSignal) => {
    setHealth({ status: 'loading' });
    try {
      await fetchApiHealth(signal);
      if (signal?.aborted) return;
      setHealth({ status: 'connected' });
    } catch (err) {
      if (signal?.aborted) return;
      setHealth({
        status: 'error',
        message:
          err instanceof Error ? err.message : 'Unable to reach the backend health endpoint.',
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkHealth(controller.signal);
    return () => controller.abort();
  }, [checkHealth]);

  if (health.status !== 'connected') {
    return (
      <section
        aria-live="polite"
        className="kb-card kb-animate-enter flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex min-w-0 items-start gap-3">
          {health.status === 'loading' ? (
            <>
              <Loader2
                className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[var(--kb-accent-text)]"
                aria-hidden="true"
              />
              <div>
                <p className="text-[15px] font-bold text-[var(--kb-text)]">
                  Checking backend health…
                </p>
                <p className="mt-0.5 text-[12px] text-[var(--kb-text-muted)]">
                  Connecting to Krikbuzz Live real-time API.
                </p>
              </div>
            </>
          ) : (
            <>
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-[var(--kb-danger)]"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-[15px] font-bold text-[var(--kb-danger)]">Backend Unavailable</p>
                <p className="mt-0.5 break-words text-[12px] text-[var(--kb-text-muted)]">
                  {health.message}
                </p>
              </div>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => void checkHealth()}
          disabled={health.status === 'loading'}
          className="kb-press inline-flex h-[44px] shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--kb-accent)] px-5 text-[13px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Retry
        </button>
      </section>
    );
  }

  return (
    <MatchSessionProvider matchId={matchId}>
      <MatchOutletContent />
    </MatchSessionProvider>
  );
}
