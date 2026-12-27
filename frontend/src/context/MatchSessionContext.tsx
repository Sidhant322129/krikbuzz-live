import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  reconcileLiveMatchState,
  shouldAcceptScorecardSnapshot,
  type AskResponse,
  type MyPredictionsResponse,
  type ScorecardBatterRow,
  type ScorecardBowlerRow,
  type ScorecardInnings,
  type ScorecardMatchResult,
  type ScorecardPartnership,
  type ScorecardTeamInfo,
  type TurningPoint,
  type WsConnectionState,
} from '@krikbuzz/shared';
import { useMatchStream, type MatchStreamSnapshot } from '../hooks/useMatchStream';
import { useAuth } from './AuthContext';
import { usePreferences, type UserPreferences } from '../hooks/usePreferences';
import {
  useCricketEventController,
  type ActiveCricketEvent,
} from '../hooks/useCricketEventController';
import { loadOfflineScorecard, saveOfflineScorecard } from '../lib/offline-scorecard';
import { shareOrDownloadScorecard } from '../lib/share-scorecard';
import type { RecentBallItem } from '../components/MatchHeroScoreboard';

export interface ScorecardSnapshot {
  matchId: string;
  cycleId?: string | null;
  cycleNumber?: number;
  oversPerInnings?: number;
  maxWickets?: number;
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
  turningPoints?: TurningPoint[];
  lastSeq: number;
  recentBalls: Array<{
    seq: number;
    batterRuns: number;
    extraRuns: number;
    extraType: string;
    totalRuns: number;
    isWicket: boolean;
    overNumber?: number;
    inningsNumber?: number;
    cycleId?: string;
  }>;
}

export interface PersistedAskItem {
  id: string;
  question: string;
  response: AskResponse;
}

export type CommentaryFilterId = 'all' | 'wickets' | 'boundaries' | 'sixes' | 'ai';

// eslint-disable-next-line react-refresh/only-export-components
export const STATUS_STYLE: Record<
  WsConnectionState,
  { label: string; dot: string; className: string }
> = {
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

const SCORECARD_RECONCILE_THROTTLE_MS = 1000;
const SCORECARD_RECONCILE_LOW_DATA_MS = 6000;

export interface MatchSessionContextValue {
  matchId: string;
  snapshot: ScorecardSnapshot | null;
  loadError: string | null;
  offlineSyncedAt: string | null;
  stream: MatchStreamSnapshot;
  initialStreamSince: number | null;
  badge: { label: string; dot: string; className: string };
  activeEvent: ActiveCricketEvent | null;
  backLive: boolean;

  // Derived authoritative match state
  totalRuns: number;
  wickets: number;
  overs: string;
  runRate: number;
  inningsNumber: number;
  currentSeq: number;
  currentCycleId: string | null;
  battingCode: string;
  homeCode: string;
  awayCode: string;
  cleanTitle: string;
  runsNeeded: number | null;
  chaseProgress: number | null;
  targetRuns: number | null;
  remainingLegalBalls: number;
  requiredRunRate: number | null;
  isFreeHit: boolean;
  creaseUpdating: boolean;
  chaseTargetUnknown: boolean;
  result: ScorecardMatchResult | null;
  recentBalls: RecentBallItem[];
  activeInningsData: ScorecardInnings | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  currentBatters: ScorecardBatterRow[];
  currentBowler: ScorecardBowlerRow | null;
  currentPartnership: ScorecardPartnership | null;

  // Preferences & actions
  prefs: UserPreferences;
  toggleCelebrations: () => void;
  toggleLowDataMode: () => void;
  toggleMotionReduced: () => void;
  toggleFocusMode: () => void;
  setFocusMode: (value: boolean) => void;
  shareState: 'idle' | 'done';
  handleShare: () => Promise<void>;

  // Shared authenticated prediction stats for streak/sidebar widgets
  userPredictionStats: MyPredictionsResponse['stats'] | null;
  setUserPredictionStats: (stats: MyPredictionsResponse['stats'] | null) => void;

  // Persistent client drafts & view state across internal route changes
  chatDraft: string;
  setChatDraft: (val: string) => void;
  askDraft: string;
  setAskDraft: (val: string) => void;
  askHistory: PersistedAskItem[];
  setAskHistory: (
    val: PersistedAskItem[] | ((prev: PersistedAskItem[]) => PersistedAskItem[]),
  ) => void;
  commentaryFilter: CommentaryFilterId;
  setCommentaryFilter: (val: CommentaryFilterId) => void;
  selectedScorecardInnings: number | null;
  setSelectedScorecardInnings: (val: number | null) => void;
  scorecardRefreshCount: number;
}

const MatchSessionContext = createContext<MatchSessionContextValue | null>(null);

export function MatchSessionProvider({
  matchId,
  children,
}: {
  matchId: string;
  children: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<ScorecardSnapshot | null>(null);
  const [initialStreamSince, setInitialStreamSince] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineSyncedAt, setOfflineSyncedAt] = useState<string | null>(null);
  const [shareState, setShareState] = useState<'idle' | 'done'>('idle');
  const [backLive, setBackLive] = useState(false);
  const [scorecardRefreshCount, setScorecardRefreshCount] = useState(0);
  const [userPredictionStats, setUserPredictionStats] = useState<
    MyPredictionsResponse['stats'] | null
  >(null);
  const { user } = useAuth();
  const prevAuthUserIdRef = useRef<string | null>(user?.id ?? null);

  // Clear user-specific state on logout or account switch even while Ask/Chat are unmounted.
  // Never wipes guest history across null -> null remounts.
  useEffect(() => {
    const prevId = prevAuthUserIdRef.current;
    const nextId = user?.id ?? null;
    prevAuthUserIdRef.current = nextId;
    if (prevId !== null && prevId !== nextId) {
      setAskHistory([]);
      setAskDraft('');
      setChatDraft('');
      setUserPredictionStats(null);
    }
  }, [user?.id]);

  // Persistent drafts & UI selections preserved across internal route switches
  const [chatDraft, setChatDraft] = useState('');
  const [askDraft, setAskDraft] = useState('');
  const [askHistory, setAskHistory] = useState<PersistedAskItem[]>([]);
  const [commentaryFilter, setCommentaryFilter] = useState<CommentaryFilterId>('all');
  const [selectedScorecardInnings, setSelectedScorecardInnings] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const reconcileAbortRef = useRef<AbortController | null>(null);
  const reconcileInFlightRef = useRef(false);
  const reconcileLastAtRef = useRef(0);
  const reconcilePendingSeqRef = useRef(0);
  const reconcilePendingCycleRef = useRef<string | null>(null);
  const reconcileRolloverAttemptsRef = useRef(0);
  const reconcileTimerRef = useRef<number | null>(null);
  const snapshotRef = useRef<ScorecardSnapshot | null>(null);
  const snapshotCycleRef = useRef<string | null>(null);
  const prevStreamStatusRef = useRef<WsConnectionState | null>(null);
  const prevBatterRunsRef = useRef<{ cycleId: string; runs: Map<string, number> } | null>(null);

  const {
    prefs,
    toggleCelebrations,
    toggleLowDataMode,
    toggleMotionReduced,
    toggleFocusMode,
    setFocusMode,
  } = usePreferences();

  // Reset per-match state only when navigating to a genuinely different matchId.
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

  const applyScorecardData = useCallback((data: ScorecardSnapshot): boolean => {
    if (!shouldAcceptScorecardSnapshot(snapshotRef.current, data)) {
      return false;
    }
    snapshotRef.current = data;
    if (data.cycleId) {
      snapshotCycleRef.current = data.cycleId;
    }
    setSnapshot(data);
    setScorecardRefreshCount((c) => c + 1);
    setOfflineSyncedAt(null);
    void saveOfflineScorecard({
      ...data,
      cycleId: data.cycleId ?? null,
    });
    return true;
  }, []);

  // Initial authoritative scorecard snapshot load.
  useEffect(() => {
    const controller = new AbortController();
    snapshotRef.current = null;
    setSnapshot(null);
    setInitialStreamSince(null);
    setLoadError(null);
    snapshotCycleRef.current = null;
    prevBatterRunsRef.current = null;
    reconcilePendingSeqRef.current = 0;
    reconcilePendingCycleRef.current = null;
    reconcileRolloverAttemptsRef.current = 0;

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
          snapshotRef.current = cached;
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

  // Single persistent WebSocket stream per match & browser tab.
  const stream = useMatchStream(matchId, initialStreamSince);

  const { activeEvent, triggerCustomEvent } = useCricketEventController({
    matchId,
    latestBall: stream.latestBall,
    enabled: prefs.celebrationsEnabled && !prefs.lowDataMode && !prefs.motionReduced,
    baselineSeq: initialStreamSince,
  });

  // Brief "Back live" indicator when recovering from an outage/catch-up state.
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

  // Preserved throttled, non-aborting scorecard reconciler with trailing catch-up & cycle guard.
  const reconcileThrottleMs = prefs.lowDataMode
    ? SCORECARD_RECONCILE_LOW_DATA_MS
    : SCORECARD_RECONCILE_THROTTLE_MS;

  const MAX_ROLLOVER_RETRIES = 4;

  const runScorecardReconcile = useCallback(async () => {
    if (reconcileInFlightRef.current || !mountedRef.current) return;

    reconcileInFlightRef.current = true;
    reconcileLastAtRef.current = Date.now();
    let shouldRetryRollover = false;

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
        const accepted = applyScorecardData(data);
        const pendingCycle = reconcilePendingCycleRef.current;
        const cycleMatchesPending =
          !pendingCycle || (Boolean(data.cycleId) && data.cycleId === pendingCycle);
        // Never clear a newer pending refresh from an older response!
        if (accepted && cycleMatchesPending && data.lastSeq >= reconcilePendingSeqRef.current) {
          reconcilePendingSeqRef.current = 0;
          reconcilePendingCycleRef.current = null;
          reconcileRolloverAttemptsRef.current = 0;
        } else if (pendingCycle && !cycleMatchesPending) {
          reconcileRolloverAttemptsRef.current += 1;
          shouldRetryRollover = reconcileRolloverAttemptsRef.current <= MAX_ROLLOVER_RETRIES;
          if (!shouldRetryRollover) {
            reconcilePendingSeqRef.current = 0;
            reconcilePendingCycleRef.current = null;
          }
        }
      }
    } catch {
      // Keep existing state on transient reconciliation error.
    } finally {
      reconcileInFlightRef.current = false;
      if (mountedRef.current && reconcilePendingSeqRef.current > 0) {
        const elapsed = Date.now() - reconcileLastAtRef.current;
        const backoff =
          shouldRetryRollover && reconcileRolloverAttemptsRef.current > 0
            ? Math.min(8000, 1000 * 2 ** (reconcileRolloverAttemptsRef.current - 1))
            : reconcileThrottleMs;
        const delay = Math.max(0, backoff - elapsed);
        if (reconcileTimerRef.current !== null) {
          window.clearTimeout(reconcileTimerRef.current);
        }
        reconcileTimerRef.current = window.setTimeout(() => {
          reconcileTimerRef.current = null;
          if (mountedRef.current) void runScorecardReconcile();
        }, delay);
      }
    }
  }, [matchId, applyScorecardData, reconcileThrottleMs]);

  useEffect(() => {
    if (!snapshot) return;
    const incomingCycle = stream.latestBall?.cycleId ?? null;
    const cycleChanged =
      Boolean(incomingCycle) && Boolean(snapshot.cycleId) && incomingCycle !== snapshot.cycleId;
    if (!cycleChanged && stream.lastSeq <= snapshot.lastSeq) return;

    if (cycleChanged) {
      if (reconcilePendingCycleRef.current !== incomingCycle) {
        reconcileRolloverAttemptsRef.current = 0;
      }
      reconcilePendingCycleRef.current = incomingCycle;
      reconcilePendingSeqRef.current = stream.lastSeq;
    } else {
      reconcilePendingSeqRef.current = Math.max(reconcilePendingSeqRef.current, stream.lastSeq);
    }
    if (reconcileInFlightRef.current) return;

    const elapsed = Date.now() - reconcileLastAtRef.current;
    if (elapsed >= reconcileThrottleMs) {
      void runScorecardReconcile();
      return;
    }

    if (reconcileTimerRef.current !== null) return;
    reconcileTimerRef.current = window.setTimeout(() => {
      reconcileTimerRef.current = null;
      if (mountedRef.current) void runScorecardReconcile();
    }, reconcileThrottleMs - elapsed);
  }, [
    matchId,
    snapshot,
    stream.lastSeq,
    stream.latestBall?.cycleId,
    runScorecardReconcile,
    reconcileThrottleMs,
  ]);

  // Single pure authoritative state reconciler (prevents mixing Innings 1 score with Innings 2 target)
  const reconciled = useMemo(
    () =>
      reconcileLiveMatchState({
        snapshot,
        streamBalls: stream.balls,
        streamLastSeq: stream.lastSeq,
        streamLatestBall: stream.latestBall,
        maxRecentBalls: prefs.lowDataMode ? 6 : 12,
      }),
    [snapshot, stream.balls, stream.lastSeq, stream.latestBall, prefs.lowDataMode],
  );

  // Immediately reconcile on innings/cycle rollover, wickets, over-ends, or completion boundaries
  // (using standard 1s bound even in low-data mode, while never looping past MAX_ROLLOVER_RETRIES).
  useEffect(() => {
    if (!snapshot || !reconciled.needsImmediateReconcile) return;
    if (reconcileRolloverAttemptsRef.current > MAX_ROLLOVER_RETRIES) return;
    if (reconcileInFlightRef.current) return;
    const urgentThrottleMs = Math.min(reconcileThrottleMs, SCORECARD_RECONCILE_THROTTLE_MS);
    const elapsed = Date.now() - reconcileLastAtRef.current;
    if (elapsed >= urgentThrottleMs) {
      void runScorecardReconcile();
      return;
    }
    if (reconcileTimerRef.current !== null) return;
    reconcileTimerRef.current = window.setTimeout(() => {
      reconcileTimerRef.current = null;
      if (mountedRef.current) void runScorecardReconcile();
    }, urgentThrottleMs - elapsed);
  }, [snapshot, reconciled.needsImmediateReconcile, reconcileThrottleMs, runScorecardReconcile]);

  const {
    totalRuns,
    wickets,
    overs,
    runRate,
    inningsNumber,
    lastSeq: currentSeq,
    cycleId: currentCycleId,
    activeInningsData,
    strikerId,
    nonStrikerId,
    currentBatters,
    currentBowler,
    currentPartnership,
    recentBalls,
    homeCode,
    awayCode,
    cleanTitle,
    battingCode,
    runsNeeded,
    chaseProgress,
    targetRuns,
    remainingLegalBalls,
    requiredRunRate,
    isFreeHit,
    creaseUpdating,
    chaseTargetUnknown,
    result,
  } = reconciled;
  const badge = STATUS_STYLE[stream.status];

  const handleShare = useCallback(async () => {
    const outcome = await shareOrDownloadScorecard({
      title: cleanTitle,
      homeCode,
      awayCode,
      inningsNumber,
      totalRuns,
      wickets,
      overs,
      runRate,
      targetRuns,
      requiredRunRate,
      resultSummary: result?.summary,
      lastSeq: currentSeq,
    });
    if (outcome !== 'unsupported') {
      setShareState('done');
      window.setTimeout(() => setShareState('idle'), 2000);
    }
  }, [
    cleanTitle,
    homeCode,
    awayCode,
    inningsNumber,
    totalRuns,
    wickets,
    overs,
    runRate,
    targetRuns,
    requiredRunRate,
    result?.summary,
    currentSeq,
  ]);

  const value = useMemo<MatchSessionContextValue>(
    () => ({
      matchId,
      snapshot,
      loadError,
      offlineSyncedAt,
      stream,
      initialStreamSince,
      badge,
      activeEvent,
      backLive,
      totalRuns,
      wickets,
      overs,
      runRate,
      inningsNumber,
      currentSeq,
      currentCycleId,
      battingCode,
      homeCode,
      awayCode,
      cleanTitle,
      runsNeeded,
      chaseProgress,
      targetRuns,
      remainingLegalBalls,
      requiredRunRate,
      isFreeHit,
      creaseUpdating,
      chaseTargetUnknown,
      result,
      recentBalls,
      activeInningsData,
      strikerId,
      nonStrikerId,
      currentBatters,
      currentBowler,
      currentPartnership,
      prefs,
      toggleCelebrations,
      toggleLowDataMode,
      toggleMotionReduced,
      toggleFocusMode,
      setFocusMode,
      shareState,
      handleShare,
      userPredictionStats,
      setUserPredictionStats,
      chatDraft,
      setChatDraft,
      askDraft,
      setAskDraft,
      askHistory,
      setAskHistory,
      commentaryFilter,
      setCommentaryFilter,
      selectedScorecardInnings,
      setSelectedScorecardInnings,
      scorecardRefreshCount,
    }),
    [
      matchId,
      snapshot,
      loadError,
      offlineSyncedAt,
      stream,
      initialStreamSince,
      badge,
      activeEvent,
      backLive,
      totalRuns,
      wickets,
      overs,
      runRate,
      inningsNumber,
      currentSeq,
      currentCycleId,
      battingCode,
      homeCode,
      awayCode,
      cleanTitle,
      runsNeeded,
      chaseProgress,
      targetRuns,
      remainingLegalBalls,
      requiredRunRate,
      isFreeHit,
      creaseUpdating,
      chaseTargetUnknown,
      result,
      recentBalls,
      activeInningsData,
      strikerId,
      nonStrikerId,
      currentBatters,
      currentBowler,
      currentPartnership,
      prefs,
      toggleCelebrations,
      toggleLowDataMode,
      toggleMotionReduced,
      toggleFocusMode,
      setFocusMode,
      shareState,
      handleShare,
      userPredictionStats,
      chatDraft,
      askDraft,
      askHistory,
      commentaryFilter,
      selectedScorecardInnings,
      scorecardRefreshCount,
    ],
  );

  return <MatchSessionContext.Provider value={value}>{children}</MatchSessionContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useMatchSession(): MatchSessionContextValue {
  const ctx = useContext(MatchSessionContext);
  if (!ctx) {
    throw new Error('useMatchSession must be used inside MatchSessionProvider');
  }
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useOptionalMatchSession(): MatchSessionContextValue | null {
  return useContext(MatchSessionContext);
}
