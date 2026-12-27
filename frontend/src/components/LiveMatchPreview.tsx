import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  MyPredictionsResponse,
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
import { PanelSkeleton, ScoreboardSkeleton } from './Skeletons';
import { MatchHeroScoreboard } from './MatchHeroScoreboard';
import { AtTheCreaseCard } from './AtTheCreaseCard';
import { PredictionPanel } from './PredictionPanel';
import { StreakCard } from './StreakCard';
import { LeaderboardCard } from './LeaderboardCard';
import { AiCommentaryFeed } from './AiCommentaryFeed';
import { WhatDidIMissBanner } from './WhatDidIMissBanner';

const MatchAnalyticsPanel = lazy(() =>
  import('./MatchAnalyticsPanel').then((m) => ({ default: m.MatchAnalyticsPanel })),
);
const ScorecardPanel = lazy(() =>
  import('./ScorecardPanel').then((m) => ({ default: m.ScorecardPanel })),
);
const FanChatPanel = lazy(() =>
  import('./FanChatPanel').then((m) => ({ default: m.FanChatPanel })),
);
const AskTheMatchPanel = lazy(() =>
  import('./AskTheMatchPanel').then((m) => ({ default: m.AskTheMatchPanel })),
);
const InningsSummaryCard = lazy(() =>
  import('./InningsSummaryCard').then((m) => ({ default: m.InningsSummaryCard })),
);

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
    className: 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]',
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
    className: 'bg-[var(--kb-four-soft)] text-[var(--kb-four-text)]',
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
  const [userPredictionStats, setUserPredictionStats] = useState<
    MyPredictionsResponse['stats'] | null
  >(null);
  const [backLive, setBackLive] = useState(false);

  const scoreboardRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const reconcileAbortRef = useRef<AbortController | null>(null);
  const reconcileInFlightRef = useRef(false);
  const reconcileLastAtRef = useRef(0);
  const reconcilePendingSeqRef = useRef(0);
  const reconcilePendingCycleRef = useRef<string | null>(null);
  const reconcileTimerRef = useRef<number | null>(null);
  const snapshotCycleRef = useRef<string | null>(null);
  const prevStreamStatusRef = useRef<WsConnectionState | null>(null);
  const prevBatterRunsRef = useRef<{ cycleId: string; runs: Map<string, number> } | null>(null);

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

  const { activeEvent, triggerCustomEvent } = useCricketEventController({
    matchId,
    latestBall: stream.latestBall,
    enabled: prefs.celebrationsEnabled && !prefs.lowDataMode && !prefs.motionReduced,
    baselineSeq: initialStreamSince,
  });

  // Brief "Back live" confirmation badge strictly when recovering from an outage/catch-up state.
  useEffect(() => {
    const prev = prevStreamStatusRef.current;
    prevStreamStatusRef.current = stream.status;
    if (
      prev &&
      (prev === 'RECONNECTING' || prev === 'CATCHING_UP' || prev === 'OFFLINE') &&
      stream.status === 'LIVE'
    ) {
      setBackLive(true);
      const id = window.setTimeout(() => setBackLive(false), 2400);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [stream.status]);

  // Detect live batter milestones (50 / 100) across consecutive reconciled snapshots in same cycle.
  useEffect(() => {
    if (!snapshot?.cycleId || !snapshot.innings || initialStreamSince === null) return;
    if (snapshot.lastSeq <= initialStreamSince) {
      const seed = new Map<string, number>();
      for (const inn of snapshot.innings) {
        for (const bat of inn.batting) seed.set(`${inn.inningsNumber}:${bat.playerId}`, bat.runs);
      }
      prevBatterRunsRef.current = { cycleId: snapshot.cycleId, runs: seed };
      return;
    }

    const prev = prevBatterRunsRef.current;
    const nextMap = new Map<string, number>();
    for (const inn of snapshot.innings) {
      for (const bat of inn.batting) {
        const key = `${inn.inningsNumber}:${bat.playerId}`;
        nextMap.set(key, bat.runs);
        if (prev && prev.cycleId === snapshot.cycleId) {
          const oldRuns = prev.runs.get(key) ?? 0;
          if (oldRuns < 100 && bat.runs >= 100) {
            triggerCustomEvent({
              dedupeKey: `${matchId}:${snapshot.cycleId}:century:${key}`,
              kind: 'century',
              headline: 'CENTURY',
              subline: `${bat.name} · ${bat.runs} (${bat.ballsFaced})`,
              seq: snapshot.lastSeq,
            });
          } else if (oldRuns < 50 && bat.runs >= 50) {
            triggerCustomEvent({
              dedupeKey: `${matchId}:${snapshot.cycleId}:fifty:${key}`,
              kind: 'fifty',
              headline: 'FIFTY',
              subline: `${bat.name} · ${bat.runs} (${bat.ballsFaced})`,
              seq: snapshot.lastSeq,
            });
          }
        }
      }
    }
    prevBatterRunsRef.current = { cycleId: snapshot.cycleId, runs: nextMap };
  }, [snapshot, matchId, initialStreamSince, triggerCustomEvent]);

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
        const cycleMatchesPending =
          !reconcilePendingCycleRef.current ||
          !data.cycleId ||
          data.cycleId === reconcilePendingCycleRef.current;
        if (
          cycleMatchesPending &&
          reconcilePendingSeqRef.current <= Math.max(targetSeq, data.lastSeq)
        ) {
          reconcilePendingSeqRef.current = 0;
          reconcilePendingCycleRef.current = null;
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

    if (cycleChanged) {
      reconcilePendingCycleRef.current = incomingCycle;
      reconcilePendingSeqRef.current = stream.lastSeq;
    } else {
      reconcilePendingSeqRef.current = Math.max(reconcilePendingSeqRef.current, stream.lastSeq);
    }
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

  const streamMatchesSnapshotCycle =
    !stream.latestBall?.cycleId ||
    !snapshot?.cycleId ||
    stream.latestBall.cycleId === snapshot.cycleId;

  const activeInningsData = useMemo(() => {
    if (!snapshot?.innings || snapshot.innings.length === 0) return null;
    if (!streamMatchesSnapshotCycle) {
      return null;
    }
    const latestInningsNo = stream.latestBall?.score?.inningsNumber ?? snapshot.inningsNumber ?? 1;
    return snapshot.innings.find((i) => i.inningsNumber === latestInningsNo) ?? null;
  }, [
    snapshot?.innings,
    snapshot?.inningsNumber,
    streamMatchesSnapshotCycle,
    stream.latestBall?.score?.inningsNumber,
  ]);

  const isInningsLive = activeInningsData?.status === 'live';
  const strikerId = isInningsLive ? (activeInningsData?.strikerId ?? null) : null;
  const nonStrikerId = isInningsLive ? (activeInningsData?.nonStrikerId ?? null) : null;

  const currentBatters = useMemo(() => {
    if (!activeInningsData || !isInningsLive) return [];
    const activeRows = activeInningsData.batting.filter((b) => b.status === 'batting');
    if (strikerId || nonStrikerId) {
      const ordered = [];
      if (strikerId) {
        const s = activeRows.find((b) => b.playerId === strikerId);
        if (s) ordered.push(s);
      }
      if (nonStrikerId && nonStrikerId !== strikerId) {
        const ns = activeRows.find((b) => b.playerId === nonStrikerId);
        if (ns) ordered.push(ns);
      }
      return ordered;
    }
    return activeRows.slice(0, 2);
  }, [activeInningsData, isInningsLive, strikerId, nonStrikerId]);

  const currentBowler = useMemo(() => {
    if (!activeInningsData || !isInningsLive) return null;
    if (!activeInningsData.currentBowlerId) return null;
    return (
      activeInningsData.bowling.find((b) => b.playerId === activeInningsData.currentBowlerId) ??
      null
    );
  }, [activeInningsData, isInningsLive]);

  const currentPartnership = useMemo(() => {
    if (!activeInningsData || !isInningsLive) return null;
    return activeInningsData.partnerships.find((p) => p.isCurrent) ?? null;
  }, [activeInningsData, isInningsLive]);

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
    streamMatchesSnapshotCycle && stream.latestBall?.score && stream.lastSeq >= snapshot.lastSeq
      ? stream.latestBall.score
      : undefined;
  const totalRuns = latestScore?.totalRuns ?? snapshot.totalRuns;
  const wickets = latestScore?.wickets ?? snapshot.wickets;
  const overs = latestScore?.overs ?? snapshot.overs;
  const runRate = latestScore?.runRate ?? snapshot.runRate;
  const inningsNumber = latestScore?.inningsNumber ?? snapshot.inningsNumber ?? 1;
  const currentSeq = Math.max(stream.lastSeq, snapshot.lastSeq);
  const currentCycleId = streamMatchesSnapshotCycle
    ? (stream.latestBall?.cycleId ?? snapshot.cycleId ?? null)
    : (snapshot.cycleId ?? null);
  const badge = STATUS_STYLE[stream.status];

  const mergedMap = new Map<
    number,
    BallWsMessage | { seq: number; totalRuns: number; extraType: string; isWicket: boolean }
  >();
  for (const b of snapshot.recentBalls) mergedMap.set(b.seq, b);
  for (const b of stream.balls) {
    if (!snapshot.cycleId || !b.cycleId || b.cycleId === snapshot.cycleId) {
      mergedMap.set(b.seq, b);
    }
  }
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
    <div className="flex flex-col gap-[18px]">
      {/* Compact Sticky Score Strip (only when main hero scrolls offscreen) */}
      {shouldShowTicker && (
        <div
          role="region"
          aria-label="Compact live score"
          className={`kb-animate-slide-down fixed top-[68px] right-0 left-0 z-20 border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur-md sm:top-[78px] ${
            !showCompactTicker ? 'md:hidden' : ''
          }`}
        >
          <div className="mx-auto flex h-11 max-w-[1220px] items-center justify-between gap-3 px-3.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5 text-xs sm:text-sm">
              <span className="rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-accent-text)]">
                {homeCode}
              </span>
              <span className="kb-num font-bold text-[var(--kb-text)]">
                {totalRuns}/{wickets}
              </span>
              <span className="kb-num text-xs text-[var(--kb-text-muted)]">({overs} ov)</span>
              <span className="kb-num hidden text-xs text-[var(--kb-text-muted)] sm:inline">
                · RR {runRate.toFixed(2)}
              </span>
              {runsNeeded !== null && (
                <span className="hidden text-xs font-bold text-[var(--kb-four-text)] md:inline">
                  · Need {runsNeeded}
                </span>
              )}
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${badge.className}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
              {badge.label}
            </span>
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

      {/* Focus Mode: Distraction-free Charcoal Hero + Live Commentary */}
      {prefs.focusMode ? (
        <div className="flex flex-col gap-[18px]">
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
            latestSeq={currentSeq}
            baselineSeq={initialStreamSince}
            latestBallReplayed={Boolean(stream.latestBall?.replayed)}
            backLive={backLive}
            cycleId={currentCycleId}
          />
          <AiCommentaryFeed
            matchId={matchId}
            reconnectCount={stream.reconnectCount}
            lastCommentaryReady={stream.lastCommentaryReady}
            latestSeq={currentSeq}
            currentCycleId={currentCycleId}
          />
        </div>
      ) : (
        /* Primary Cream Bento Grid Workspace
           Desktop (>=1024px): 3-col grid [1fr 1fr 0.95fr], 18px gap
           - Row 1: Charcoal Hero (span 2) + Perforated Prediction Ticket (col 3)
           - Row 2: At the crease (col 1) + Run flow (col 2) + Right Rail [Streak + Leaderboard] (col 3, span 2)
           - Row 3: Ball-by-ball Commentary (span 2)
           - Below: Grounded Highlights, Full Scorecard, Discussion (Chat + Ask AI)
           Tablet (768–1023px): 2-col balanced Bento
           Mobile (<768px): Single column with bottom 5-tab bar */
        <>
          <div className="grid grid-cols-1 items-start gap-[18px] md:grid-cols-2 lg:grid-cols-[1fr_1fr_0.95fr]">
            {/* Row 1, Col 1–2: Charcoal Hero Scoreboard */}
            <div
              className={`h-full md:col-span-2 ${mobileTab === 'live' ? 'block' : 'hidden md:block'}`}
            >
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
                latestSeq={currentSeq}
                baselineSeq={initialStreamSince}
                latestBallReplayed={Boolean(stream.latestBall?.replayed)}
                backLive={backLive}
                cycleId={currentCycleId}
              />
            </div>

            {/* Row 1, Col 3: Perforated Over Prediction Ticket */}
            <div
              id="section-predict"
              className={`h-full scroll-mt-24 ${
                mobileTab === 'live' || mobileTab === 'predict' ? 'block' : 'hidden md:block'
              }`}
            >
              <PredictionPanel
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastPredictionLocked={stream.lastPredictionLocked}
                lastOverSettled={stream.lastOverSettled}
                onStatsChange={setUserPredictionStats}
              />
            </div>

            {/* Row 2, Col 1: At the crease (Compact Player Rows) */}
            <div className={`${mobileTab === 'live' ? 'block' : 'hidden md:block'}`}>
              <AtTheCreaseCard
                battingTeamName={activeInningsData?.battingTeam.name}
                currentBatters={currentBatters}
                currentBowler={currentBowler}
                currentPartnership={currentPartnership}
                strikerId={strikerId}
                isLive={isInningsLive}
              />
            </div>

            {/* Row 2, Col 2: Run flow (Orange rounded bars / Green cumulative line) */}
            <div className={`${mobileTab === 'stats' ? 'block' : 'hidden md:block'}`}>
              <Suspense fallback={<PanelSkeleton lines={5} />}>
                <MatchAnalyticsPanel
                  innings={snapshot.innings ?? []}
                  currentInningsNumber={inningsNumber}
                />
              </Suspense>
            </div>

            {/* Row 2–3, Col 3: Streak (real authenticated data only) + Leaderboard */}
            <aside
              id="section-leaderboard"
              aria-label="Prediction streak and leaderboard"
              className={`flex scroll-mt-24 flex-col gap-[18px] lg:col-start-3 lg:row-span-2 lg:row-start-2 ${
                mobileTab === 'predict' ? 'flex' : 'hidden md:flex'
              }`}
            >
              {userPredictionStats && <StreakCard stats={userPredictionStats} />}
              <LeaderboardCard
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastLeaderboardUpdate={stream.lastLeaderboardUpdate}
              />
            </aside>

            {/* Row 3, Col 1–2: Ball-by-ball Commentary */}
            <div
              id="section-commentary"
              className={`scroll-mt-24 md:col-span-2 ${mobileTab === 'live' ? 'block' : 'hidden md:block'}`}
            >
              <AiCommentaryFeed
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastCommentaryReady={stream.lastCommentaryReady}
                latestSeq={currentSeq}
                currentCycleId={currentCycleId}
              />
            </div>
          </div>

          {/* Grounded Match Highlights (shown only when summaries exist) */}
          <div className={mobileTab === 'live' ? 'block' : 'hidden md:block'}>
            <Suspense fallback={null}>
              <InningsSummaryCard
                matchId={matchId}
                reconnectCount={stream.reconnectCount}
                lastSummaryReady={stream.lastSummaryReady}
              />
            </Suspense>
          </div>

          {/* Full MCC-Reconciled Scorecard */}
          <div className={mobileTab === 'scorecard' ? 'block' : 'hidden md:block'}>
            <Suspense fallback={<PanelSkeleton lines={6} />}>
              <ScorecardPanel
                innings={snapshot.innings ?? []}
                homeTeam={snapshot.homeTeam}
                awayTeam={snapshot.awayTeam}
                targetRuns={snapshot.targetRuns}
                requiredRunRate={snapshot.requiredRunRate}
                result={snapshot.result}
                currentInningsNumber={inningsNumber}
              />
            </Suspense>
          </div>

          {/* Discussion Row: Fan Chat + Ask the Match (items-start prevents half-empty stretch!) */}
          <div
            id="section-chat"
            className={`scroll-mt-24 grid grid-cols-1 items-start gap-[18px] lg:grid-cols-2 ${
              mobileTab === 'chat' ? 'grid' : 'hidden md:grid'
            }`}
          >
            {/* Mobile tab switcher inside Chat section */}
            <div
              role="tablist"
              aria-label="Discussion and AI Q&A"
              className="grid grid-cols-2 gap-1 rounded-full bg-[var(--kb-surface)] p-1 shadow-[var(--kb-shadow-sm)] lg:hidden"
            >
              <button
                type="button"
                role="tab"
                aria-selected={railTab === 'chat'}
                onClick={() => setRailTab('chat')}
                className={`kb-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full text-[13px] font-bold ${
                  railTab === 'chat'
                    ? 'bg-[var(--kb-text)] text-[var(--kb-surface)]'
                    : 'text-[var(--kb-text-muted)]'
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
                className={`kb-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full text-[13px] font-bold ${
                  railTab === 'ask'
                    ? 'bg-[var(--kb-accent)] text-[var(--kb-accent-ink)]'
                    : 'text-[var(--kb-text-muted)]'
                }`}
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
                Ask AI
              </button>
            </div>

            <div className={railTab === 'chat' ? 'block' : 'hidden lg:block'}>
              <Suspense fallback={<PanelSkeleton lines={4} />}>
                <FanChatPanel
                  matchId={matchId}
                  connectionStatus={stream.status}
                  reconnectCount={stream.reconnectCount}
                  lastChatMessage={stream.lastChatMessage}
                  latestBall={stream.latestBall}
                />
              </Suspense>
            </div>

            <div id="section-ask" className={railTab === 'ask' ? 'block' : 'hidden lg:block'}>
              <Suspense fallback={<PanelSkeleton lines={4} />}>
                <AskTheMatchPanel matchId={matchId} />
              </Suspense>
            </div>
          </div>
        </>
      )}

      {/* Mobile Bottom 5-Tab Navigation (<768px) */}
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
                className={`relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ${
                  isActive ? 'text-[var(--kb-accent-text)]' : 'text-[var(--kb-text-muted)]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="kb-animate-nav-indicator absolute top-0 h-[3px] w-8 origin-center rounded-full bg-[var(--kb-accent)]"
                  />
                )}
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
