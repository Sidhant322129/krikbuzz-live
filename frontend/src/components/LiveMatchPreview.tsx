import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  ClipboardList,
  HelpCircle,
  MessageSquare,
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
import { useMatchUi } from '../context/MatchUiContext';
import { shareOrDownloadScorecard } from '../lib/share-scorecard';
import { loadOfflineScorecard, saveOfflineScorecard } from '../lib/offline-scorecard';
import { ScoreboardSkeleton } from './Skeletons';
import { MatchHeroScoreboard } from './MatchHeroScoreboard';
import { PredictionPanel } from './PredictionPanel';
import { LeaderboardCard } from './LeaderboardCard';
import { FanChatPanel } from './FanChatPanel';
import { AiCommentaryFeed } from './AiCommentaryFeed';
import { AskTheMatchPanel } from './AskTheMatchPanel';
import { InningsSummaryCard } from './InningsSummaryCard';
import { ScorecardPanel } from './ScorecardPanel';
import { MatchAnalyticsPanel } from './MatchAnalyticsPanel';
import { WhatDidIMissBanner } from './WhatDidIMissBanner';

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

const SCORECARD_RECONCILE_THROTTLE_MS = 1000;

const STATUS_STYLE: Record<WsConnectionState, { label: string; dot: string; className: string }> = {
  LIVE: {
    label: 'LIVE',
    dot: 'bg-[var(--kb-accent)]',
    className: 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]',
  },
  CONNECTING: {
    label: 'CONNECTING',
    dot: 'bg-[var(--kb-warning)]',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  RECONNECTING: {
    label: 'RECONNECTING',
    dot: 'bg-[var(--kb-warning)]',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  CATCHING_UP: {
    label: 'CATCHING UP',
    dot: 'bg-[var(--kb-four)]',
    className: 'bg-[var(--kb-four-soft)] text-[var(--kb-four)]',
  },
  OFFLINE: {
    label: 'OFFLINE',
    dot: 'bg-[var(--kb-danger)]',
    className: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]',
  },
  ERROR: {
    label: 'ERROR',
    dot: 'bg-[var(--kb-danger)]',
    className: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]',
  },
};

type MobileTabId = 'live' | 'scorecard' | 'stats' | 'predict' | 'chat';
type RailTabId = 'chat' | 'ask';

const MOBILE_TABS: Array<{
  id: MobileTabId;
  sectionId: string;
  label: string;
  Icon: typeof Activity;
}> = [
  { id: 'live', sectionId: 'section-live', label: 'Live', Icon: Activity },
  { id: 'scorecard', sectionId: 'section-scorecard', label: 'Scorecard', Icon: ClipboardList },
  { id: 'stats', sectionId: 'section-analytics', label: 'Stats', Icon: BarChart3 },
  { id: 'predict', sectionId: 'section-predict', label: 'Predict', Icon: Target },
  { id: 'chat', sectionId: 'section-chat', label: 'Chat', Icon: MessageSquare },
];

const SECTION_SHORTCUTS: Record<string, { sectionId: string; mobileTab: MobileTabId }> = {
  '1': { sectionId: 'section-live', mobileTab: 'live' },
  '2': { sectionId: 'section-scorecard', mobileTab: 'scorecard' },
  '3': { sectionId: 'section-analytics', mobileTab: 'stats' },
  '4': { sectionId: 'section-predict', mobileTab: 'predict' },
  '5': { sectionId: 'section-chat', mobileTab: 'chat' },
};

const OBSERVED_SECTION_IDS = [
  'section-live',
  'section-scorecard',
  'section-analytics',
  'section-predict',
  'section-chat',
] as const;

export function LiveMatchPreview({ matchId = 'demo' }: { matchId?: string }) {
  const [snapshot, setSnapshot] = useState<ScorecardSnapshot | null>(null);
  const [initialStreamSince, setInitialStreamSince] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineSyncedAt, setOfflineSyncedAt] = useState<string | null>(null);
  const [shareState, setShareState] = useState<'idle' | 'done'>('idle');
  const [showCompactTicker, setShowCompactTicker] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTabId>('live');
  const [railTab, setRailTab] = useState<RailTabId>('chat');

  const scoreboardRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const reconcileAbortRef = useRef<AbortController | null>(null);
  const reconcileInFlightRef = useRef(false);
  const reconcileLastAtRef = useRef(0);
  const reconcilePendingSeqRef = useRef(0);
  const reconcileTimerRef = useRef<number | null>(null);
  const snapshotCycleRef = useRef<string | null>(null);

  const { setActiveSectionId, setFocusMode: setUiFocusMode } = useMatchUi();
  const {
    prefs,
    toggleCelebrations,
    toggleLowDataMode,
    toggleMotionReduced,
    toggleFocusMode,
    setFocusMode,
  } = usePreferences();

  // Sync focus mode to MatchUiContext so AppShell hides links to unrendered sections.
  useEffect(() => {
    setUiFocusMode(prefs.focusMode);
    if (prefs.focusMode) {
      setActiveSectionId('section-live');
    }
    return () => setUiFocusMode(false);
  }, [prefs.focusMode, setUiFocusMode, setActiveSectionId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (reconcileTimerRef.current !== null) {
        window.clearTimeout(reconcileTimerRef.current);
        reconcileTimerRef.current = null;
      }
      reconcileAbortRef.current?.abort();
    };
  }, [matchId]);

  const applyScorecardData = useCallback((data: ScorecardSnapshot) => {
    const cycleChanged =
      snapshotCycleRef.current !== null &&
      Boolean(data.cycleId) &&
      snapshotCycleRef.current !== data.cycleId;

    if (data.cycleId) {
      snapshotCycleRef.current = data.cycleId;
    }

    setSnapshot((prev) => {
      if (!prev || cycleChanged) return data;
      return prev.lastSeq > data.lastSeq ? prev : data;
    });
    setOfflineSyncedAt(null);
    void saveOfflineScorecard({
      ...data,
      cycleId: data.cycleId ?? null,
    });
  }, []);

  // Initial scorecard snapshot load.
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
        applyScorecardData(data);
        setInitialStreamSince((prev) => (prev === null ? data.lastSeq : prev));
        setLoadError(null);
      })
      .catch(async (err: unknown) => {
        if (controller.signal.aborted) return;
        const cached = await loadOfflineScorecard(matchId);
        if (controller.signal.aborted) return;
        if (cached) {
          snapshotCycleRef.current = cached.cycleId ?? null;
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
  }, [matchId, applyScorecardData]);

  const stream = useMatchStream(matchId, initialStreamSince);

  const { activeEvent } = useCricketEventController({
    matchId,
    latestBall: stream.latestBall,
    enabled: prefs.celebrationsEnabled && !prefs.lowDataMode && !prefs.motionReduced,
    baselineSeq: initialStreamSince,
  });

  // Throttled scorecard reconciler: at most 1 request in flight, ~1s interval,
  // never aborts an in-flight request when rapid balls arrive, and always catches up
  // with a trailing fetch if a newer seq arrived during flight.
  const runScorecardReconcile = useCallback(async () => {
    if (reconcileInFlightRef.current || !mountedRef.current) return;

    reconcileInFlightRef.current = true;
    reconcileLastAtRef.current = Date.now();
    const targetSeq = reconcilePendingSeqRef.current;

    const controller = new AbortController();
    reconcileAbortRef.current = controller;

    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as ScorecardSnapshot;
      if (!mountedRef.current || controller.signal.aborted) return;
      if (typeof data.totalRuns === 'number' && typeof data.lastSeq === 'number') {
        applyScorecardData(data);
        if (reconcilePendingSeqRef.current <= Math.max(targetSeq, data.lastSeq)) {
          reconcilePendingSeqRef.current = 0;
        }
      }
    } catch {
      // Keep existing state on transient reconciliation error.
    } finally {
      reconcileInFlightRef.current = false;
      if (mountedRef.current && reconcilePendingSeqRef.current > 0) {
        const elapsed = Date.now() - reconcileLastAtRef.current;
        const delay = Math.max(0, SCORECARD_RECONCILE_THROTTLE_MS - elapsed);
        if (reconcileTimerRef.current !== null) {
          window.clearTimeout(reconcileTimerRef.current);
        }
        reconcileTimerRef.current = window.setTimeout(() => {
          reconcileTimerRef.current = null;
          if (mountedRef.current) void runScorecardReconcile();
        }, delay);
      }
    }
  }, [matchId, applyScorecardData]);

  // Trigger throttled reconciliation on every new seq (or cycle change).
  useEffect(() => {
    if (!snapshot) return;
    const incomingCycle = stream.latestBall?.cycleId ?? null;
    const cycleChanged =
      Boolean(incomingCycle) && Boolean(snapshot.cycleId) && incomingCycle !== snapshot.cycleId;
    if (!cycleChanged && stream.lastSeq <= snapshot.lastSeq) return;

    reconcilePendingSeqRef.current = Math.max(reconcilePendingSeqRef.current, stream.lastSeq);
    if (reconcileInFlightRef.current) return;

    const elapsed = Date.now() - reconcileLastAtRef.current;
    if (elapsed >= SCORECARD_RECONCILE_THROTTLE_MS) {
      void runScorecardReconcile();
      return;
    }

    if (reconcileTimerRef.current !== null) return;
    reconcileTimerRef.current = window.setTimeout(() => {
      reconcileTimerRef.current = null;
      if (mountedRef.current) void runScorecardReconcile();
    }, SCORECARD_RECONCILE_THROTTLE_MS - elapsed);
  }, [matchId, snapshot, stream.lastSeq, stream.latestBall?.cycleId, runScorecardReconcile]);

  // Show compact sticky live ticker when scoreboard scrolls out of view.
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
  }, [snapshot]);

  // Scroll-spy IntersectionObserver so desktop top nav reflects the section currently in view.
  useEffect(() => {
    if (!snapshot || prefs.focusMode || typeof IntersectionObserver === 'undefined') return;

    const visibleRatios = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visibleRatios.set(entry.target.id, entry.intersectionRatio);
          } else {
            visibleRatios.delete(entry.target.id);
          }
        }
        if (visibleRatios.size === 0) return;
        let bestId = OBSERVED_SECTION_IDS[0] as string;
        let bestRatio = -1;
        for (const id of OBSERVED_SECTION_IDS) {
          const r = visibleRatios.get(id) ?? -1;
          if (r > bestRatio) {
            bestRatio = r;
            bestId = id;
          }
        }
        setActiveSectionId(bestId);
      },
      {
        rootMargin: '-20% 0px -55% 0px',
        threshold: [0, 0.15, 0.4, 0.75],
      },
    );

    for (const id of OBSERVED_SECTION_IDS) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [snapshot, prefs.focusMode, setActiveSectionId]);

  // Keyboard shortcuts (1–5 section nav, F focus mode) — never intercept when typing.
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

      const shortcut = SECTION_SHORTCUTS[e.key];
      if (shortcut) {
        e.preventDefault();
        setMobileTab(shortcut.mobileTab);
        setActiveSectionId(shortcut.sectionId);
        const el = document.getElementById(shortcut.sectionId);
        if (el) {
          el.scrollIntoView({ behavior: prefs.motionReduced ? 'auto' : 'smooth' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prefs.focusMode, prefs.motionReduced, toggleFocusMode, setFocusMode, setActiveSectionId]);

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
  const currentCycleId = stream.latestBall?.cycleId ?? snapshot.cycleId ?? null;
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

  // On mobile (<768px), always show compact score strip when viewing a non-Live tab.
  const shouldShowTicker = showCompactTicker || mobileTab !== 'live';

  const handleMobileTabClick = (tab: (typeof MOBILE_TABS)[number]) => {
    setMobileTab(tab.id);
    setActiveSectionId(tab.sectionId);
    window.scrollTo({ top: 0, behavior: prefs.motionReduced ? 'auto' : 'smooth' });
  };

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      {/* Compact Sticky Broadcast Ticker */}
      {shouldShowTicker && (
        <div
          role="region"
          aria-label="Compact live score"
          className={`kb-animate-slide-down fixed top-14 right-0 left-0 z-20 border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur-md sm:top-16 ${
            !showCompactTicker ? 'md:hidden' : ''
          }`}
        >
          <div className="mx-auto flex h-11 max-w-[1440px] items-center justify-between gap-3 px-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5 text-xs sm:text-sm">
              <span className="rounded bg-[var(--kb-accent-soft)] px-2 py-0.5 text-xs font-bold text-[var(--kb-accent)]">
                {homeCode}
              </span>
              <span className="kb-num font-extrabold text-[var(--kb-text)]">
                {totalRuns}/{wickets}
              </span>
              <span className="kb-num text-xs text-[var(--kb-text-muted)]">({overs} ov)</span>
              <span className="kb-num hidden text-xs text-[var(--kb-text-muted)] sm:inline">
                · CRR {runRate.toFixed(2)}
              </span>
              {runsNeeded !== null && (
                <span className="hidden text-xs font-semibold text-[var(--kb-four)] md:inline">
                  · Need {runsNeeded}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wide uppercase ${badge.className}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                {badge.label}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Spacer on mobile when compact ticker is pinned on non-Live tabs */}
      {mobileTab !== 'live' && <div className="h-9 md:hidden" aria-hidden="true" />}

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
            Offline — showing cached scorecard snapshot
          </span>
          <span className="kb-num font-mono text-xs">
            Synced {new Date(offlineSyncedAt).toLocaleTimeString()}
          </span>
        </div>
      )}

      {/* Hero Scoreboard — visible on all >=768px screens, and on Mobile Live tab */}
      <div className={mobileTab === 'live' ? 'block' : 'hidden md:block'}>
        <MatchHeroScoreboard
          scoreboardRef={scoreboardRef}
          cleanTitle={cleanTitle}
          homeCode={homeCode}
          awayCode={awayCode}
          inningsNumber={inningsNumber}
          totalRuns={totalRuns}
          wickets={wickets}
          overs={overs}
          runRate={runRate}
          requiredRunRate={snapshot.requiredRunRate}
          remainingLegalBalls={snapshot.remainingLegalBalls}
          targetRuns={snapshot.targetRuns}
          runsNeeded={runsNeeded}
          chaseProgress={chaseProgress}
          result={snapshot.result}
          currentBatters={currentBatters}
          currentBowler={currentBowler}
          currentPartnership={currentPartnership}
          recentBalls={recent}
          isFreeHit={Boolean(stream.latestBall?.freeHitDelivery)}
          status={stream.status}
          badge={badge}
          activeEvent={activeEvent}
          shareState={shareState}
          onShare={() => void handleShare()}
          prefs={prefs}
          onToggleCelebrations={toggleCelebrations}
          onToggleLowData={toggleLowDataMode}
          onToggleMotion={toggleMotionReduced}
          onToggleFocus={toggleFocusMode}
        />
      </div>

      {/* Focus Mode: Distraction-free Scoreboard + Live Commentary */}
      {prefs.focusMode ? (
        <div className="kb-animate-enter">
          <AiCommentaryFeed
            matchId={matchId}
            reconnectCount={stream.reconnectCount}
            lastCommentaryReady={stream.lastCommentaryReady}
            latestSeq={currentSeq}
            currentCycleId={currentCycleId}
          />
        </div>
      ) : (
        /* Main Responsive Match Workspace
           Desktop (>=1024px): 8/12 Main Column + 4/12 Sticky Right Rail
           Tablet (768–1023px): Single column with Predict + Leaderboard side-by-side
           Mobile (<768px): All panels stay mounted; toggled cleanly by bottom 5-tab bar */
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12 lg:gap-6">
          {/* MAIN COLUMN (Desktop 8/12) */}
          <div className="flex flex-col gap-5 lg:col-span-8 lg:gap-6">
            {/* Commentary & Grounded Highlights (Mobile: Live tab) */}
            <div
              className={
                mobileTab === 'live'
                  ? 'flex flex-col gap-5 lg:gap-6'
                  : 'hidden md:flex md:flex-col md:gap-5 lg:gap-6'
              }
            >
              <AiCommentaryFeed
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastCommentaryReady={stream.lastCommentaryReady}
                latestSeq={currentSeq}
                currentCycleId={currentCycleId}
              />
              <InningsSummaryCard
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastSummaryReady={stream.lastSummaryReady}
              />
            </div>

            {/* Scorecard (Mobile: Scorecard tab) */}
            <div className={mobileTab === 'scorecard' ? 'block' : 'hidden md:block'}>
              <ScorecardPanel
                innings={snapshot.innings ?? []}
                homeTeam={snapshot.homeTeam}
                awayTeam={snapshot.awayTeam}
                targetRuns={snapshot.targetRuns}
                requiredRunRate={snapshot.requiredRunRate}
                result={snapshot.result}
                currentInningsNumber={inningsNumber}
              />
            </div>

            {/* Analytics (Mobile: Stats tab) */}
            <div className={mobileTab === 'stats' ? 'block' : 'hidden md:block'}>
              <MatchAnalyticsPanel
                innings={snapshot.innings ?? []}
                currentInningsNumber={inningsNumber}
              />
            </div>
          </div>

          {/* RIGHT RAIL (Desktop 4/12, Sticky & Internally Scrollable) */}
          <aside
            aria-label="Predictions, leaderboard, chat and AI Q&A"
            className={`kb-scroll flex flex-col gap-5 lg:sticky lg:col-span-4 lg:overflow-y-auto lg:pr-1 ${
              showCompactTicker
                ? 'lg:top-[7.25rem] lg:max-h-[calc(100vh-8rem)]'
                : 'lg:top-20 lg:max-h-[calc(100vh-6rem)]'
            }`}
          >
            {/* Predictions + Leaderboard (Tablet: side by side; Mobile: Predict tab) */}
            <div
              className={
                mobileTab === 'predict'
                  ? 'grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-1'
                  : 'hidden gap-5 md:grid md:grid-cols-2 lg:grid-cols-1'
              }
            >
              <div id="section-predict" className="scroll-mt-24">
                <PredictionPanel
                  matchId={matchId}
                  reconnectCount={stream.reconnectCount}
                  lastPredictionLocked={stream.lastPredictionLocked}
                  lastOverSettled={stream.lastOverSettled}
                />
              </div>
              <LeaderboardCard
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastLeaderboardUpdate={stream.lastLeaderboardUpdate}
              />
            </div>

            {/* Unified Tabbed Panel: Chat | Ask AI (Mobile: Chat tab) */}
            <div
              id="section-chat"
              className={`scroll-mt-24 flex-col rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] shadow-[var(--kb-shadow-sm)] ${
                mobileTab === 'chat' ? 'flex' : 'hidden md:flex'
              }`}
            >
              <div
                role="tablist"
                aria-label="Discussion and AI Q&A"
                className="grid grid-cols-2 gap-1 border-b border-[var(--kb-border)] p-1.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={railTab === 'chat'}
                  onClick={() => setRailTab('chat')}
                  className={`kb-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-xs font-bold transition-colors sm:text-sm ${
                    railTab === 'chat'
                      ? 'bg-[var(--kb-accent)] text-[#080D16]'
                      : 'text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface-elevated)] hover:text-[var(--kb-text)]'
                  }`}
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={railTab === 'ask'}
                  onClick={() => setRailTab('ask')}
                  className={`kb-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-xs font-bold transition-colors sm:text-sm ${
                    railTab === 'ask'
                      ? 'bg-[var(--kb-blue)] text-white'
                      : 'text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface-elevated)] hover:text-[var(--kb-text)]'
                  }`}
                >
                  <HelpCircle className="h-4 w-4" aria-hidden="true" />
                  Ask AI
                </button>
              </div>

              <div
                role="tabpanel"
                aria-label="Fan Chat"
                className={railTab === 'chat' ? 'kb-animate-tab block' : 'hidden'}
              >
                <FanChatPanel
                  matchId={matchId}
                  connectionStatus={stream.status}
                  reconnectCount={stream.reconnectCount}
                  lastChatMessage={stream.lastChatMessage}
                  latestBall={stream.latestBall}
                  embedded
                />
              </div>

              <div
                id="section-ask"
                role="tabpanel"
                aria-label="Ask the Match"
                className={railTab === 'ask' ? 'kb-animate-tab block' : 'hidden'}
              >
                <AskTheMatchPanel matchId={matchId} embedded />
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Mobile Bottom 5-Tab Navigation (<768px — matches AppShell desktop nav hidden md:flex) */}
      {!prefs.focusMode && (
        <nav
          aria-label="Match centre sections"
          className="fixed right-0 bottom-0 left-0 z-30 grid grid-cols-5 border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/96 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md md:hidden"
        >
          {MOBILE_TABS.map((tab) => {
            const { id, label, Icon } = tab;
            const isActive = mobileTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleMobileTabClick(tab)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-xs font-semibold transition-colors ${
                  isActive ? 'text-[var(--kb-accent)]' : 'text-[var(--kb-text-muted)]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-0.5 w-10 rounded-full bg-[var(--kb-accent)]"
                  />
                )}
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
