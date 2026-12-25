import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { fetchApiHealth } from '../lib/health';
import { loadOfflineScorecard } from '../lib/offline-scorecard';
import { MatchSessionProvider, useMatchSession } from '../context/MatchSessionContext';
import { WhatDidIMissBanner } from './WhatDidIMissBanner';
import { ScoreboardSkeleton } from './Skeletons';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

const ROUTE_TITLES: Record<string, string> = {
  scorecard: 'Full Scorecard',
  commentary: 'Ball-by-Ball Commentary',
  analytics: 'Match Analytics',
  predictions: 'Over Predictions',
  leaderboard: 'Live Leaderboard',
  chat: 'Fan Chat',
  ask: 'Ask the Match AI',
};

function MatchOutletContent({
  healthError,
  onRetryHealth,
}: {
  healthError: string | null;
  onRetryHealth: () => void;
}) {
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
    prefs,
  } = useMatchSession();
  const location = useLocation();
  const navigate = useNavigate();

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
    const navState = location.state as { focusTarget?: string } | null;
    const hasSeqParam = new URLSearchParams(location.search).has('seq');
    if (navState?.focusTarget || location.hash === '#section-scorecard' || hasSeqParam) {
      return;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname, location.search, location.hash, location.state]);

  // Route-aware 1–5 keyboard shortcuts across all match routes (single persistent listener).
  useEffect(() => {
    const encodedMatchId = encodeURIComponent(matchId);
    const shortcutMap: Record<string, string> = {
      '1': matchId === 'demo' ? '/' : `/matches/${encodedMatchId}`,
      '2': `/matches/${encodedMatchId}/scorecard`,
      '3': `/matches/${encodedMatchId}/analytics`,
      '4': `/matches/${encodedMatchId}/predictions`,
      '5': `/matches/${encodedMatchId}/chat`,
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
      if (isEditableElement(e.target)) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"], [role="menu"]')) return;
      const targetPath = shortcutMap[e.key];
      if (!targetPath) return;
      e.preventDefault();
      if (location.pathname !== targetPath) {
        navigate(targetPath);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [matchId, location.pathname, navigate]);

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
        motionReduced={prefs.motionReduced}
      />

      {(offlineSyncedAt || healthError) && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[18px] bg-[var(--kb-warning-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--kb-warning)]"
        >
          <span className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            {offlineSyncedAt
              ? 'Offline — showing cached public scorecard snapshot (read-only)'
              : 'Live backend unreachable — attempting to reconnect'}
          </span>
          <div className="flex items-center gap-2">
            {offlineSyncedAt && (
              <span className="kb-num font-mono text-xs">
                Synced {new Date(offlineSyncedAt).toLocaleTimeString()}
              </span>
            )}
            {healthError && (
              <button
                type="button"
                onClick={onRetryHealth}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--kb-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text)] hover:opacity-90"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry
              </button>
            )}
          </div>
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
 *
 * B1 offline cold-start: if /api/health fails, probes IndexedDB for a previously
 * synced public scorecard and mounts read-only offline view instead of dead-ending.
 */
export function MatchLayout() {
  const params = useParams<{ matchId?: string }>();
  const matchId = params.matchId ?? 'demo';
  const [health, setHealth] = useState<
    | { status: 'loading' }
    | { status: 'connected' }
    | { status: 'offline-cached'; message: string }
    | { status: 'error'; message: string }
  >({ status: 'loading' });

  const checkHealth = useCallback(
    async (signal?: AbortSignal) => {
      setHealth({ status: 'loading' });
      try {
        await fetchApiHealth(signal);
        if (signal?.aborted) return;
        setHealth({ status: 'connected' });
      } catch (err) {
        if (signal?.aborted) return;
        const message =
          err instanceof Error ? err.message : 'Unable to reach the backend health endpoint.';
        // Cold-start offline recovery: allow cached public scorecard to mount immediately.
        const cached = await loadOfflineScorecard(matchId);
        if (signal?.aborted) return;
        if (cached) {
          setHealth({ status: 'offline-cached', message });
          return;
        }
        setHealth({ status: 'error', message });
      }
    },
    [matchId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void checkHealth(controller.signal);
    return () => controller.abort();
  }, [checkHealth]);

  if (health.status !== 'connected' && health.status !== 'offline-cached') {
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
                <p className="mt-1 text-[11px] text-[var(--kb-text-muted)]">
                  No cached offline scorecard found for this match yet.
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
      <MatchOutletContent
        healthError={health.status === 'offline-cached' ? health.message : null}
        onRetryHealth={() => void checkHealth()}
      />
    </MatchSessionProvider>
  );
}
