import { useEffect, useState } from 'react';
import {
  Activity,
  ClipboardList,
  HelpCircle,
  MessageSquare,
  Radio,
  Target,
  WifiOff,
  Zap,
} from 'lucide-react';
import type {
  BallWsMessage,
  ScorecardInnings,
  ScorecardMatchResult,
  ScorecardTeamInfo,
  WsConnectionState,
} from '@krikbuzz/shared';
import { useMatchStream } from '../hooks/useMatchStream';
import { PredictionPanel } from './PredictionPanel';
import { LeaderboardCard } from './LeaderboardCard';
import { FanChatPanel } from './FanChatPanel';
import { AiCommentaryFeed } from './AiCommentaryFeed';
import { AskTheMatchPanel } from './AskTheMatchPanel';
import { InningsSummaryCard } from './InningsSummaryCard';
import { ScorecardPanel } from './ScorecardPanel';
import { MatchAnalyticsPanel } from './MatchAnalyticsPanel';
import { WhatDidIMissBanner } from './WhatDidIMissBanner';
import { WicketAlertsToggle } from './WicketAlertsToggle';
import { loadOfflineScorecard, saveOfflineScorecard } from '../lib/offline-scorecard';

interface ScorecardSnapshot {
  matchId: string;
  cycleId?: string | null;
  title: string;
  status: string;
  inningsNumber?: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  remainingLegalBalls?: number;
  targetRuns?: number | null;
  requiredRunRate?: number | null;
  homeTeam?: ScorecardTeamInfo | null;
  awayTeam?: ScorecardTeamInfo | null;
  result?: ScorecardMatchResult | null;
  innings?: ScorecardInnings[];
  lastSeq: number;
  recentBalls: Array<{
    seq: number;
    batterRuns: number;
    extraRuns: number;
    extraType: string;
    totalRuns: number;
    isWicket: boolean;
  }>;
}

const STATUS_STYLE: Record<WsConnectionState, { label: string; className: string }> = {
  LIVE: {
    label: 'LIVE',
    className: 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]',
  },
  CONNECTING: {
    label: 'CONNECTING',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  RECONNECTING: {
    label: 'RECONNECTING',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  CATCHING_UP: {
    label: 'CATCHING UP',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  OFFLINE: {
    label: 'OFFLINE',
    className: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]',
  },
  ERROR: {
    label: 'ERROR',
    className: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]',
  },
};

function formatBallChip(b: { totalRuns: number; extraType: string; isWicket: boolean }): {
  text: string;
  tone: string;
} {
  if (b.isWicket) {
    return {
      text: 'W',
      tone: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)] border-[var(--kb-danger)]/40',
    };
  }
  if (b.extraType === 'wide') {
    return {
      text: `${b.totalRuns}Wd`,
      tone: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border-[var(--kb-warning)]/40',
    };
  }
  if (b.extraType === 'no_ball') {
    return {
      text: `${b.totalRuns}Nb`,
      tone: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border-[var(--kb-warning)]/40',
    };
  }
  if (b.totalRuns === 6) {
    return { text: '6', tone: 'bg-[var(--kb-accent)] text-white border-[var(--kb-accent)]' };
  }
  if (b.totalRuns === 4) {
    return {
      text: '4',
      tone: 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)] border-[var(--kb-accent)]/40',
    };
  }
  return {
    text: String(b.totalRuns),
    tone: 'bg-[var(--kb-surface-muted)] text-[var(--kb-text)] border-[var(--kb-border)]',
  };
}

export function LiveMatchPreview({ matchId = 'demo' }: { matchId?: string }) {
  const [snapshot, setSnapshot] = useState<ScorecardSnapshot | null>(null);
  const [initialStreamSince, setInitialStreamSince] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineSyncedAt, setOfflineSyncedAt] = useState<string | null>(null);
  const [lowDataMode, setLowDataMode] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Scorecard unavailable (HTTP ${res.status})`);
        return (await res.json()) as ScorecardSnapshot;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (typeof data.totalRuns !== 'number' || typeof data.lastSeq !== 'number') {
          setLoadError('Scorecard data unavailable');
          return;
        }
        setSnapshot((prev) => (prev && prev.lastSeq > data.lastSeq ? prev : data));
        setInitialStreamSince((prev) => (prev === null ? data.lastSeq : prev));
        setOfflineSyncedAt(null);
        setLoadError(null);
        void saveOfflineScorecard({
          ...data,
          cycleId: data.cycleId ?? null,
        });
      })
      .catch(async (err: unknown) => {
        if (controller.signal.aborted) return;
        const cached = await loadOfflineScorecard(matchId);
        if (controller.signal.aborted) return;
        if (cached) {
          setSnapshot(cached);
          setInitialStreamSince((prev) => (prev === null ? cached.lastSeq : prev));
          setOfflineSyncedAt(cached.syncedAt);
          setLoadError(null);
          return;
        }
        setLoadError(
          navigator.onLine
            ? err instanceof Error
              ? err.message
              : 'Unable to load scorecard'
            : 'You are offline and no cached scorecard is saved yet. Connect once to sync.',
        );
      });

    return () => controller.abort();
  }, [matchId]);

  // Only open WebSocket AFTER initial scorecard snapshot loads; keep cursor stable across scorecard reconciliations.
  const stream = useMatchStream(matchId, initialStreamSince);

  // Keep full scorecard fresh on wicket, end of over, or when a ball message lacks score data.
  useEffect(() => {
    if (!snapshot) return;
    if (stream.lastSeq <= snapshot.lastSeq) return;
    const shouldRefresh =
      !stream.latestBall?.score ||
      Boolean(stream.latestBall?.isWicket) ||
      stream.latestBall?.legalBallCount === 6;
    if (!shouldRefresh) return;

    const controller = new AbortController();
    fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as ScorecardSnapshot;
        if (controller.signal.aborted) return;
        if (typeof data.totalRuns === 'number' && typeof data.lastSeq === 'number') {
          setSnapshot((prev) => (prev && prev.lastSeq > data.lastSeq ? prev : data));
          setOfflineSyncedAt(null);
          void saveOfflineScorecard({
            ...data,
            cycleId: data.cycleId ?? null,
          });
        }
      })
      .catch(() => {
        // Keep existing state on transient reconciliation error.
      });
    return () => controller.abort();
  }, [
    matchId,
    snapshot,
    stream.lastSeq,
    stream.latestBall?.score,
    stream.latestBall?.isWicket,
    stream.latestBall?.legalBallCount,
  ]);

  if (loadError) {
    return (
      <section className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6">
        <div className="flex items-center gap-2 text-sm text-[var(--kb-text-muted)]">
          <WifiOff className="h-4 w-4 text-[var(--kb-danger)]" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      </section>
    );
  }

  if (!snapshot) {
    return (
      <section className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6">
        <p className="text-sm text-[var(--kb-text-muted)]">Loading live match scorecard…</p>
      </section>
    );
  }

  const latestScore =
    stream.latestBall?.score && stream.lastSeq >= snapshot.lastSeq
      ? stream.latestBall.score
      : undefined;
  const totalRuns = latestScore?.totalRuns ?? snapshot.totalRuns;
  const wickets = latestScore?.wickets ?? snapshot.wickets;
  const overs = latestScore?.overs ?? snapshot.overs;
  const runRate = latestScore?.runRate ?? snapshot.runRate;
  const inningsNumber = latestScore?.inningsNumber ?? snapshot.inningsNumber ?? 1;
  const currentSeq = Math.max(stream.lastSeq, snapshot.lastSeq);
  const badge = STATUS_STYLE[stream.status];

  // Merge snapshot + streamed deliveries, deduplicated by seq, newest first
  const mergedMap = new Map<
    number,
    BallWsMessage | { seq: number; totalRuns: number; extraType: string; isWicket: boolean }
  >();
  for (const b of snapshot.recentBalls) mergedMap.set(b.seq, b);
  for (const b of stream.balls) mergedMap.set(b.seq, b);
  const recent = [...mergedMap.values()]
    .sort((a, b) => b.seq - a.seq)
    .slice(0, lowDataMode ? 6 : 10);

  const teamParts = snapshot.title.split(/\s+vs\.?\s+/i);
  const homeCode = (teamParts[0]?.trim().slice(0, 3) || 'T1').toUpperCase();
  const awayCode = (teamParts[1]?.trim().slice(0, 3) || 'T2').toUpperCase();
  const latestIsWicket = Boolean(stream.latestBall?.isWicket);
  const latestIsBoundary =
    stream.latestBall?.boundaryType === 'four' || stream.latestBall?.boundaryType === 'six';

  return (
    <div className="flex flex-col gap-6 pb-20 sm:pb-0">
      {/* Compact sticky mobile scoreboard strip */}
      <div
        aria-hidden="true"
        className="sticky top-16 z-20 flex items-center justify-between gap-2 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)]/95 px-3 py-2 text-xs shadow-sm backdrop-blur sm:hidden"
      >
        <span className="truncate font-bold text-[var(--kb-text)]">
          {homeCode} {totalRuns}/{wickets} ({overs})
        </span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
          {badge.label}
        </span>
      </div>

      <WhatDidIMissBanner
        matchId={matchId}
        episode={stream.reconnectEpisode}
        liveLastSeq={currentSeq}
      />

      {offlineSyncedAt && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--kb-warning)]/40 bg-[var(--kb-warning-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--kb-warning)]"
        >
          <span className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Offline — showing last verified scorecard snapshot (seq #{snapshot.lastSeq})
          </span>
          <span className="font-mono text-[11px]">
            Last synced: {new Date(offlineSyncedAt).toLocaleTimeString()}
          </span>
        </div>
      )}

      <section
        id="section-live"
        aria-labelledby="live-match-heading"
        className={`rounded-2xl border bg-[var(--kb-surface)] p-5 shadow-sm transition-colors sm:p-8 ${
          !lowDataMode && latestIsWicket
            ? 'border-[var(--kb-danger)]/50'
            : !lowDataMode && latestIsBoundary
              ? 'border-[var(--kb-accent)]/50'
              : 'border-[var(--kb-border)]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
                Innings {inningsNumber} · Match Centre
              </p>
              <span className="rounded-full bg-[var(--kb-surface-muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
                Simulated Demo
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 min-w-10 items-center justify-center rounded-lg bg-[var(--kb-accent)] px-2 text-xs font-bold text-white">
                {homeCode}
              </span>
              <h1
                id="live-match-heading"
                className="text-xl font-bold tracking-tight text-[var(--kb-text)] sm:text-2xl"
              >
                {snapshot.title}
              </h1>
              <span className="inline-flex h-8 min-w-10 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2 text-xs font-bold text-[var(--kb-text)]">
                {awayCode}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <WicketAlertsToggle />
            <button
              type="button"
              onClick={() => setLowDataMode((v) => !v)}
              aria-pressed={lowDataMode}
              className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
                lowDataMode
                  ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                  : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
              }`}
            >
              <Zap className="h-3 w-3" aria-hidden="true" />
              {lowDataMode ? 'Low-data on' : 'Low-data'}
            </button>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase ${badge.className}`}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              {badge.label}
            </span>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <p className="text-4xl font-bold tracking-tight text-[var(--kb-text)] sm:text-5xl">
            {totalRuns}/{wickets}
          </p>
          <p className="text-sm font-medium text-[var(--kb-text-muted)] sm:text-base">
            Overs <span className="text-[var(--kb-text)]">{overs}</span>
          </p>
          <p className="text-sm font-medium text-[var(--kb-text-muted)] sm:text-base">
            CRR <span className="text-[var(--kb-text)]">{runRate.toFixed(2)}</span>
          </p>
          {typeof snapshot.remainingLegalBalls === 'number' && (
            <p className="text-sm font-medium text-[var(--kb-text-muted)] sm:text-base">
              Balls left{' '}
              <span className="text-[var(--kb-text)]">{snapshot.remainingLegalBalls}</span>
            </p>
          )}
          <p className="font-mono text-xs text-[var(--kb-text-muted)]">seq #{currentSeq}</p>
        </div>

        {stream.latestBall?.freeHitDelivery && (
          <p className="mt-3 inline-flex rounded-full bg-[var(--kb-warning-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-warning)] uppercase">
            Free Hit Delivery
          </p>
        )}

        <div className="mt-6">
          <p className="mb-2 text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
            Recent Deliveries
          </p>
          <div className="flex flex-wrap items-center gap-2" aria-label="Recent deliveries">
            {recent.length === 0 ? (
              <span className="text-xs text-[var(--kb-text-muted)]">
                Waiting for next delivery…
              </span>
            ) : (
              recent.map((b) => {
                const chip = formatBallChip(b);
                return (
                  <span
                    key={b.seq}
                    className={`inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-xs font-semibold ${chip.tone}`}
                  >
                    {chip.text}
                  </span>
                );
              })
            )}
          </div>
        </div>
      </section>

      <div id="section-predict" className="grid scroll-mt-24 grid-cols-1 gap-6 lg:grid-cols-2">
        <PredictionPanel
          matchId={matchId}
          reconnectCount={stream.reconnectCount}
          lastPredictionLocked={stream.lastPredictionLocked}
          lastOverSettled={stream.lastOverSettled}
        />
        <LeaderboardCard
          matchId={matchId}
          reconnectCount={stream.reconnectCount}
          lastLeaderboardUpdate={stream.lastLeaderboardUpdate}
        />
      </div>

      <InningsSummaryCard
        matchId={matchId}
        reconnectCount={stream.reconnectCount}
        lastSummaryReady={stream.lastSummaryReady}
      />

      <ScorecardPanel
        innings={snapshot.innings ?? []}
        homeTeam={snapshot.homeTeam}
        awayTeam={snapshot.awayTeam}
        targetRuns={snapshot.targetRuns}
        requiredRunRate={snapshot.requiredRunRate}
        result={snapshot.result}
        currentInningsNumber={inningsNumber}
      />

      <MatchAnalyticsPanel innings={snapshot.innings ?? []} currentInningsNumber={inningsNumber} />

      <div id="section-ask" className="grid scroll-mt-24 grid-cols-1 gap-6 lg:grid-cols-2">
        <AiCommentaryFeed
          matchId={matchId}
          reconnectCount={stream.reconnectCount}
          lastCommentaryReady={stream.lastCommentaryReady}
        />
        <AskTheMatchPanel matchId={matchId} />
      </div>

      <div id="section-chat" className="scroll-mt-24">
        <FanChatPanel
          matchId={matchId}
          connectionStatus={stream.status}
          reconnectCount={stream.reconnectCount}
          lastChatMessage={stream.lastChatMessage}
          latestBall={stream.latestBall}
        />
      </div>

      {/* Mobile-only bottom quick-navigation bar (only working destinations) */}
      <nav
        aria-label="Match centre sections"
        className="fixed right-0 bottom-0 left-0 z-30 grid grid-cols-5 border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur sm:hidden"
      >
        <a
          href="#section-live"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[var(--kb-text)] hover:text-[var(--kb-accent)]"
        >
          <Activity className="h-4 w-4" aria-hidden="true" />
          Live
        </a>
        <a
          href="#section-scorecard"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[var(--kb-text)] hover:text-[var(--kb-accent)]"
        >
          <ClipboardList className="h-4 w-4" aria-hidden="true" />
          Card
        </a>
        <a
          href="#section-predict"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[var(--kb-text)] hover:text-[var(--kb-accent)]"
        >
          <Target className="h-4 w-4" aria-hidden="true" />
          Predict
        </a>
        <a
          href="#section-ask"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[var(--kb-text)] hover:text-[var(--kb-accent)]"
        >
          <HelpCircle className="h-4 w-4" aria-hidden="true" />
          Ask
        </a>
        <a
          href="#section-chat"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[var(--kb-text)] hover:text-[var(--kb-accent)]"
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          Chat
        </a>
      </nav>
    </div>
  );
}
