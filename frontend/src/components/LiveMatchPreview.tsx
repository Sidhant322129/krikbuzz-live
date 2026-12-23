import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ClipboardList,
  HelpCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  Radio,
  Share2,
  Target,
  WifiOff,
} from 'lucide-react';
import type {
  BallWsMessage,
  ScorecardInnings,
  ScorecardMatchResult,
  ScorecardTeamInfo,
  WsConnectionState,
} from '@krikbuzz/shared';
import { useMatchStream } from '../hooks/useMatchStream';
import { usePreferences } from '../hooks/usePreferences';
import { useCricketEventController } from '../hooks/useCricketEventController';
import { getDeliveryChipMeta } from '../lib/delivery';
import { shareOrDownloadScorecard } from '../lib/share-scorecard';
import { loadOfflineScorecard, saveOfflineScorecard } from '../lib/offline-scorecard';
import { CricketEventRibbon } from './CricketEventRibbon';
import { PreferencesPopover } from './PreferencesPopover';
import { ScoreboardSkeleton } from './Skeletons';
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

const STATUS_STYLE: Record<WsConnectionState, { label: string; dot: string; className: string }> = {
  LIVE: {
    label: 'LIVE',
    dot: 'bg-[var(--kb-accent)]',
    className:
      'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)] border border-[var(--kb-accent)]/30',
  },
  CONNECTING: {
    label: 'CONNECTING',
    dot: 'bg-[var(--kb-warning)]',
    className:
      'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border border-[var(--kb-warning)]/30',
  },
  RECONNECTING: {
    label: 'RECONNECTING',
    dot: 'bg-[var(--kb-warning)]',
    className:
      'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border border-[var(--kb-warning)]/30',
  },
  CATCHING_UP: {
    label: 'CATCHING UP',
    dot: 'bg-[var(--kb-four)]',
    className: 'bg-[var(--kb-four-soft)] text-[var(--kb-four)] border border-[var(--kb-four)]/30',
  },
  OFFLINE: {
    label: 'OFFLINE',
    dot: 'bg-[var(--kb-danger)]',
    className:
      'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)] border border-[var(--kb-danger)]/30',
  },
  ERROR: {
    label: 'ERROR',
    dot: 'bg-[var(--kb-danger)]',
    className:
      'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)] border border-[var(--kb-danger)]/30',
  },
};

const SECTION_SHORTCUTS: Record<string, string> = {
  '1': 'section-live',
  '2': 'section-predict',
  '3': 'section-scorecard',
  '4': 'section-analytics',
  '5': 'section-ask',
  '6': 'section-chat',
};

const MOBILE_TABS = [
  { id: 'section-live', label: 'Live', Icon: Activity },
  { id: 'section-scorecard', label: 'Card', Icon: ClipboardList },
  { id: 'section-predict', label: 'Predict', Icon: Target },
  { id: 'section-ask', label: 'Ask', Icon: HelpCircle },
  { id: 'section-chat', label: 'Chat', Icon: MessageSquare },
] as const;

export function LiveMatchPreview({ matchId = 'demo' }: { matchId?: string }) {
  const [snapshot, setSnapshot] = useState<ScorecardSnapshot | null>(null);
  const [initialStreamSince, setInitialStreamSince] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineSyncedAt, setOfflineSyncedAt] = useState<string | null>(null);
  const [shareState, setShareState] = useState<'idle' | 'done'>('idle');
  const [showCompactTicker, setShowCompactTicker] = useState(false);
  const [activeNavId, setActiveNavId] = useState<string>('section-live');

  const scoreboardRef = useRef<HTMLElement | null>(null);
  const {
    prefs,
    toggleCelebrations,
    toggleLowDataMode,
    toggleMotionReduced,
    toggleFocusMode,
    setFocusMode,
  } = usePreferences();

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

  const stream = useMatchStream(matchId, initialStreamSince);

  const { activeEvent } = useCricketEventController({
    matchId,
    latestBall: stream.latestBall,
    enabled: prefs.celebrationsEnabled && !prefs.lowDataMode && !prefs.motionReduced,
    baselineSeq: initialStreamSince,
  });

  // Reconcile full scorecard on wicket, end of over, or when a ball frame lacks score data.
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

  // Show compact sticky live ticker only when the main scoreboard scrolls out of view.
  useEffect(() => {
    const el = scoreboardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setShowCompactTicker(!entry.isIntersecting);
      },
      { threshold: 0.1, rootMargin: '-64px 0px 0px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [snapshot !== null]);

  // Keyboard shortcuts (1–6 section nav, F focus mode) — never intercept when typing.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFocusMode();
        return;
      }

      if (e.key === 'Escape' && prefs.focusMode) {
        setFocusMode(false);
        return;
      }

      const sectionId = SECTION_SHORTCUTS[e.key];
      if (sectionId) {
        const el = document.getElementById(sectionId);
        if (el) {
          e.preventDefault();
          setActiveNavId(sectionId);
          el.scrollIntoView({ behavior: prefs.motionReduced ? 'auto' : 'smooth' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prefs.focusMode, prefs.motionReduced, toggleFocusMode, setFocusMode]);

  const activeInningsData = useMemo(() => {
    if (!snapshot?.innings || snapshot.innings.length === 0) return null;
    const latestInningsNo = stream.latestBall?.score?.inningsNumber ?? snapshot.inningsNumber ?? 1;
    return (
      snapshot.innings.find((i) => i.inningsNumber === latestInningsNo) ??
      snapshot.innings[snapshot.innings.length - 1] ??
      null
    );
  }, [snapshot?.innings, snapshot?.inningsNumber, stream.latestBall?.score?.inningsNumber]);

  const currentBatters = useMemo(() => {
    if (!activeInningsData) return [];
    return activeInningsData.batting.filter((b) => b.status === 'batting').slice(0, 2);
  }, [activeInningsData]);

  const currentBowler = useMemo(() => {
    if (!activeInningsData || activeInningsData.bowling.length === 0) return null;
    return activeInningsData.bowling[activeInningsData.bowling.length - 1] ?? null;
  }, [activeInningsData]);

  const currentPartnership = useMemo(() => {
    if (!activeInningsData) return null;
    return (
      activeInningsData.partnerships.find((p) => p.isCurrent) ??
      activeInningsData.partnerships[activeInningsData.partnerships.length - 1] ??
      null
    );
  }, [activeInningsData]);

  if (loadError) {
    return (
      <section className="kb-animate-enter rounded-2xl border border-[var(--kb-danger)]/35 bg-[var(--kb-surface)] p-6">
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

  const mergedMap = new Map<
    number,
    BallWsMessage | { seq: number; totalRuns: number; extraType: string; isWicket: boolean }
  >();
  for (const b of snapshot.recentBalls) mergedMap.set(b.seq, b);
  for (const b of stream.balls) mergedMap.set(b.seq, b);
  const recent = [...mergedMap.values()]
    .sort((a, b) => b.seq - a.seq)
    .slice(0, prefs.lowDataMode ? 6 : 12);

  const teamParts = snapshot.title.split(/\s+vs\.?\s+/i);
  const homeCode =
    snapshot.homeTeam?.shortCode ?? (teamParts[0]?.trim().slice(0, 3) || 'T1').toUpperCase();
  const awayCode =
    snapshot.awayTeam?.shortCode ?? (teamParts[1]?.trim().slice(0, 3) || 'T2').toUpperCase();
  const cleanTitle = snapshot.title.replace(/\s*\(Simulated Demo\)\s*/i, '');

  const runsNeeded =
    snapshot.targetRuns && snapshot.targetRuns > totalRuns ? snapshot.targetRuns - totalRuns : null;
  const chaseProgress =
    snapshot.targetRuns && snapshot.targetRuns > 0
      ? Math.min(100, Math.round((totalRuns / snapshot.targetRuns) * 100))
      : null;

  const handleShare = async () => {
    const outcome = await shareOrDownloadScorecard({
      title: cleanTitle,
      homeCode,
      awayCode,
      inningsNumber,
      totalRuns,
      wickets,
      overs,
      runRate,
      targetRuns: snapshot.targetRuns,
      requiredRunRate: snapshot.requiredRunRate,
      resultSummary: snapshot.result?.summary,
      lastSeq: currentSeq,
    });
    if (outcome !== 'unsupported') {
      setShareState('done');
      window.setTimeout(() => setShareState('idle'), 2000);
    }
  };

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      {/* Compact Sticky Broadcast Ticker — appears smoothly once main scoreboard scrolls away */}
      {showCompactTicker && (
        <div
          role="region"
          aria-label="Compact live score"
          className="kb-animate-slide-down fixed top-14 right-0 left-0 z-20 border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur-md sm:top-16"
        >
          <div className="mx-auto flex h-10 max-w-7xl items-center justify-between gap-3 px-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5 text-xs">
              <span className="rounded bg-[var(--kb-accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--kb-accent)]">
                {homeCode}
              </span>
              <span className="kb-num font-extrabold text-[var(--kb-text)]">
                {totalRuns}/{wickets}
              </span>
              <span className="kb-num text-[var(--kb-text-muted)]">({overs} ov)</span>
              <span className="kb-num hidden text-[var(--kb-text-muted)] sm:inline">
                · CRR {runRate.toFixed(2)}
              </span>
              {runsNeeded !== null && (
                <span className="hidden text-[var(--kb-four)] md:inline">· Need {runsNeeded}</span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase ${badge.className}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                {badge.label}
              </span>
            </div>
          </div>
        </div>
      )}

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
            Offline — showing cached scorecard snapshot (seq #{snapshot.lastSeq})
          </span>
          <span className="kb-num font-mono text-[11px]">
            Synced {new Date(offlineSyncedAt).toLocaleTimeString()}
          </span>
        </div>
      )}

      {/* ================================================================
          HERO BROADCAST SCOREBOARD
         ================================================================ */}
      <section
        id="section-live"
        ref={scoreboardRef}
        aria-labelledby="live-match-heading"
        className={`kb-scoreboard-surface kb-animate-enter scroll-mt-20 overflow-hidden rounded-2xl border bg-[var(--kb-surface)] p-4 shadow-[var(--kb-shadow-md)] transition-colors sm:p-6 lg:p-7 ${
          activeEvent?.kind === 'wicket'
            ? 'border-[var(--kb-wicket)]/55'
            : activeEvent?.kind === 'six'
              ? 'border-[var(--kb-six)]/55'
              : activeEvent?.kind === 'four'
                ? 'border-[var(--kb-four)]/55'
                : 'border-[var(--kb-border)]'
        }`}
      >
        {/* Top Metadata & Utility Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--kb-border)]/70 pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--kb-surface-elevated)] px-2 py-0.5 text-[10px] font-bold tracking-wider text-[var(--kb-text-secondary)] uppercase">
              Innings {inningsNumber}
            </span>
            <span className="rounded-md border border-[var(--kb-border)] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--kb-text-muted)] uppercase">
              T20 · Simulated Demo
            </span>
            <span className="kb-num hidden font-mono text-[10px] text-[var(--kb-text-muted)] sm:inline">
              seq #{currentSeq}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <WicketAlertsToggle />
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share or download scorecard"
              title="Download shareable scorecard image"
              className="kb-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 text-[11px] font-semibold text-[var(--kb-text-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]"
            >
              {shareState === 'done' ? (
                <Check className="h-3.5 w-3.5 text-[var(--kb-accent)]" aria-hidden="true" />
              ) : (
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{shareState === 'done' ? 'Saved' : 'Share'}</span>
            </button>
            <button
              type="button"
              onClick={toggleFocusMode}
              aria-pressed={prefs.focusMode}
              title="Match Focus Mode (shortcut: F)"
              className={`kb-press inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold ${
                prefs.focusMode
                  ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                  : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]'
              }`}
            >
              {prefs.focusMode ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{prefs.focusMode ? 'Exit focus' : 'Focus'}</span>
            </button>
            <PreferencesPopover
              prefs={prefs}
              onToggleCelebrations={toggleCelebrations}
              onToggleLowData={toggleLowDataMode}
              onToggleMotion={toggleMotionReduced}
              onToggleFocus={toggleFocusMode}
            />
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold tracking-wider uppercase sm:text-[11px] ${badge.className}`}
            >
              <span className="relative flex h-2 w-2">
                {stream.status === 'LIVE' && !prefs.lowDataMode && (
                  <span
                    className={`kb-animate-live-ping absolute inline-flex h-full w-full rounded-full ${badge.dot}`}
                  />
                )}
                <span className={`relative inline-flex h-2 w-2 rounded-full ${badge.dot}`} />
              </span>
              {badge.label}
            </span>
          </div>
        </div>

        {/* Main Teams & Score Row */}
        <div className="mt-5 grid grid-cols-1 items-center gap-5 lg:grid-cols-12">
          {/* Team Identity + Score */}
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex h-8 min-w-11 items-center justify-center rounded-lg bg-[var(--kb-accent)] px-2 text-xs font-extrabold tracking-wide text-[#080D16]">
                {homeCode}
              </span>
              <h1
                id="live-match-heading"
                className="text-lg font-bold tracking-tight text-[var(--kb-text)] sm:text-xl lg:text-2xl"
              >
                {cleanTitle}
              </h1>
              <span className="inline-flex h-8 min-w-11 items-center justify-center rounded-lg border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] px-2 text-xs font-extrabold tracking-wide text-[var(--kb-text-secondary)]">
                {awayCode}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <p
                key={`${totalRuns}-${wickets}`}
                className="kb-num kb-animate-score text-5xl leading-none font-extrabold tracking-tight text-[var(--kb-text)] sm:text-6xl"
              >
                {totalRuns}/{wickets}
              </p>

              <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                <div>
                  <span className="block text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                    Overs
                  </span>
                  <span className="kb-num text-lg font-bold text-[var(--kb-text)] sm:text-xl">
                    {overs}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                    CRR
                  </span>
                  <span className="kb-num text-lg font-bold text-[var(--kb-text)] sm:text-xl">
                    {runRate.toFixed(2)}
                  </span>
                </div>
                {typeof snapshot.requiredRunRate === 'number' &&
                  snapshot.requiredRunRate > 0 &&
                  !snapshot.result && (
                    <div>
                      <span className="block text-[10px] font-bold tracking-wider text-[var(--kb-four)] uppercase">
                        RRR
                      </span>
                      <span className="kb-num text-lg font-bold text-[var(--kb-four)] sm:text-xl">
                        {snapshot.requiredRunRate.toFixed(2)}
                      </span>
                    </div>
                  )}
                {typeof snapshot.remainingLegalBalls === 'number' && (
                  <div>
                    <span className="block text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                      Balls left
                    </span>
                    <span className="kb-num text-lg font-bold text-[var(--kb-text)] sm:text-xl">
                      {snapshot.remainingLegalBalls}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Chase Target Progress Bar (shown only when real target exists) */}
            {snapshot.targetRuns && !snapshot.result && chaseProgress !== null && (
              <div className="mt-4 max-w-md">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium">
                  <span className="text-[var(--kb-text-secondary)]">
                    Target{' '}
                    <strong className="kb-num text-[var(--kb-text)]">{snapshot.targetRuns}</strong>
                    {runsNeeded !== null && (
                      <>
                        {' '}
                        · Need{' '}
                        <strong className="kb-num text-[var(--kb-four)]">{runsNeeded}</strong> runs
                      </>
                    )}
                  </span>
                  <span className="kb-num text-[var(--kb-text-muted)]">{chaseProgress}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--kb-surface-elevated)]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[var(--kb-accent)] to-[var(--kb-four)] transition-all duration-500 ease-out"
                    style={{ width: `${chaseProgress}%` }}
                  />
                </div>
              </div>
            )}

            {snapshot.result && (
              <p className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[var(--kb-six)]/40 bg-[var(--kb-six-soft)] px-3 py-1 text-xs font-bold text-[var(--kb-six)]">
                {snapshot.result.summary}
              </p>
            )}
          </div>

          {/* Right Side: Live Match Context (Active Batters / Bowler / Partnership) */}
          <div className="flex flex-col gap-2.5 lg:col-span-5">
            {(currentBatters.length > 0 || currentBowler) && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                {currentBatters.length > 0 && (
                  <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)]/70 px-3.5 py-2.5">
                    <p className="mb-1.5 text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                      At the crease
                    </p>
                    <div className="flex flex-col gap-1">
                      {currentBatters.map((bat, idx) => (
                        <div
                          key={bat.playerId}
                          className="flex items-center justify-between text-xs"
                        >
                          <span className="truncate font-semibold text-[var(--kb-text)]">
                            {bat.name}
                            {idx === 0 && (
                              <span className="ml-1 text-[var(--kb-accent)]" aria-label="striker">
                                *
                              </span>
                            )}
                          </span>
                          <span className="kb-num font-mono font-bold text-[var(--kb-text)]">
                            {bat.runs}
                            <span className="ml-0.5 font-normal text-[var(--kb-text-muted)]">
                              ({bat.ballsFaced})
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {currentBowler && (
                  <div className="flex items-center justify-between rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)]/70 px-3.5 py-2.5 text-xs">
                    <div>
                      <p className="text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                        Bowler
                      </p>
                      <p className="mt-0.5 font-semibold text-[var(--kb-text)]">
                        {currentBowler.name}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="kb-num font-mono font-bold text-[var(--kb-text)]">
                        {currentBowler.wickets}-{currentBowler.runsConceded}
                      </p>
                      <p className="kb-num font-mono text-[10px] text-[var(--kb-text-muted)]">
                        {currentBowler.overs} ov · Econ {currentBowler.economy.toFixed(1)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {currentPartnership && (
              <div className="flex items-center justify-between rounded-lg border border-[var(--kb-border)]/70 bg-[var(--kb-surface-muted)] px-3 py-1.5 text-[11px]">
                <span className="text-[var(--kb-text-muted)]">
                  Partnership:{' '}
                  <span className="font-semibold text-[var(--kb-text-secondary)]">
                    {currentPartnership.batter1Name} &amp; {currentPartnership.batter2Name}
                  </span>
                </span>
                <span className="kb-num font-mono font-bold text-[var(--kb-accent)]">
                  {currentPartnership.runs} ({currentPartnership.balls})
                </span>
              </div>
            )}

            {stream.latestBall?.freeHitDelivery && (
              <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--kb-freehit)]/45 bg-[var(--kb-freehit-soft)] px-2.5 py-1 text-[10px] font-extrabold tracking-wider text-[var(--kb-freehit)] uppercase">
                <Radio className="h-3 w-3" aria-hidden="true" />
                Free Hit Delivery Active
              </div>
            )}
          </div>
        </div>

        {/* Inline Broadcast Event Ribbon (FOUR / SIX / WICKET / FREE HIT) */}
        {activeEvent && <CricketEventRibbon event={activeEvent} />}

        {/* Recent Deliveries Strip */}
        <div className="mt-5 flex flex-col gap-2 border-t border-[var(--kb-border)]/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="shrink-0 text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
            Recent Deliveries
          </p>
          <div
            className="flex flex-wrap items-center gap-1.5 sm:gap-2"
            aria-label="Recent deliveries"
          >
            {recent.length === 0 ? (
              <span className="text-xs text-[var(--kb-text-muted)]">
                Waiting for next delivery…
              </span>
            ) : (
              recent.map((b, idx) => {
                const chip = getDeliveryChipMeta(b);
                return (
                  <span
                    key={b.seq}
                    title={`Delivery #${b.seq}: ${chip.label}`}
                    aria-label={chip.label}
                    className={`kb-num inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs sm:h-9 sm:min-w-9 ${chip.className} ${
                      idx === 0 && !prefs.lowDataMode
                        ? 'kb-animate-chip ring-2 ring-[var(--kb-accent-ring)]'
                        : ''
                    }`}
                  >
                    {chip.text}
                  </span>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Focus Mode: Distraction-free Scoreboard + Live Commentary */}
      {prefs.focusMode ? (
        <div className="kb-animate-enter">
          <AiCommentaryFeed
            matchId={matchId}
            reconnectCount={stream.reconnectCount}
            lastCommentaryReady={stream.lastCommentaryReady}
          />
        </div>
      ) : (
        <>
          {/* Row 1: Balanced Two-Column Broadcast Hub (Predictions + Leaderboard + Commentary) */}
          <div
            id="section-predict"
            className="grid scroll-mt-24 grid-cols-1 gap-5 lg:grid-cols-12 lg:gap-6"
          >
            <div className="flex flex-col gap-5 lg:col-span-7 lg:gap-6">
              <AiCommentaryFeed
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastCommentaryReady={stream.lastCommentaryReady}
              />
              <InningsSummaryCard
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastSummaryReady={stream.lastSummaryReady}
              />
            </div>

            <div className="flex flex-col gap-5 lg:col-span-5 lg:gap-6">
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
          </div>

          {/* Row 2: Full-width Broadcast Scorecard */}
          <ScorecardPanel
            innings={snapshot.innings ?? []}
            homeTeam={snapshot.homeTeam}
            awayTeam={snapshot.awayTeam}
            targetRuns={snapshot.targetRuns}
            requiredRunRate={snapshot.requiredRunRate}
            result={snapshot.result}
            currentInningsNumber={inningsNumber}
          />

          {/* Row 3: Full-width Match Analytics & Replay Scrubber */}
          <MatchAnalyticsPanel
            innings={snapshot.innings ?? []}
            currentInningsNumber={inningsNumber}
          />

          {/* Row 4: AI Intelligence & Live Discussion */}
          <div
            id="section-ask"
            className="grid scroll-mt-24 grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6"
          >
            <AskTheMatchPanel matchId={matchId} />
            <div id="section-chat" className="scroll-mt-24">
              <FanChatPanel
                matchId={matchId}
                connectionStatus={stream.status}
                reconnectCount={stream.reconnectCount}
                lastChatMessage={stream.lastChatMessage}
                latestBall={stream.latestBall}
              />
            </div>
          </div>
        </>
      )}

      {/* Mobile-only Fixed 5-Tab Bottom Navigation Bar with Safe Area */}
      <nav
        aria-label="Match centre sections"
        className="fixed right-0 bottom-0 left-0 z-30 grid grid-cols-5 border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/96 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md sm:hidden"
      >
        {MOBILE_TABS.map(({ id, label, Icon }) => {
          const isActive = activeNavId === id;
          return (
            <a
              key={id}
              href={`#${id}`}
              onClick={() => setActiveNavId(id)}
              aria-current={isActive ? 'true' : undefined}
              className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
                isActive ? 'text-[var(--kb-accent)]' : 'text-[var(--kb-text-muted)]'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-0.5 w-8 rounded-full bg-[var(--kb-accent)]"
                />
              )}
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </a>
          );
        })}
      </nav>
    </div>
  );
}
