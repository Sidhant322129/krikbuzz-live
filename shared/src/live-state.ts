import { calculateRequiredRunRate } from './cricket/statistics.js';
import type { BallWsMessage } from './realtime/types.js';
import type {
  ScorecardBatterRow,
  ScorecardBowlerRow,
  ScorecardInnings,
  ScorecardMatchResult,
  ScorecardPartnership,
  ScorecardTeamInfo,
} from './scorecard.js';

export interface ReconcilableRecentBall {
  seq: number;
  totalRuns: number;
  extraType: string;
  isWicket: boolean;
  overNumber?: number;
  inningsNumber?: number;
  cycleId?: string;
}

export interface ReconcilableSnapshot {
  matchId: string;
  cycleId?: string | null;
  cycleNumber?: number;
  title: string;
  status: string;
  oversPerInnings?: number;
  maxWickets?: number;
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
  recentBalls: ReconcilableRecentBall[];
}

export interface ReconciledLiveMatchState {
  /** Authoritative source selected for header score/innings fields. */
  source: 'empty' | 'snapshot' | 'stream';
  cycleId: string | null;
  /** Sequence matching the displayed score/state (used for pinned Ask & share). */
  lastSeq: number;
  /** Separate stream recovery cursor; may lead `lastSeq` on scoreless replay frames. */
  recoveryCursorSeq: number;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  oversPerInnings: number;
  remainingLegalBalls: number;
  targetRuns: number | null;
  runsNeeded: number | null;
  chaseProgress: number | null;
  requiredRunRate: number | null;
  /** True in Innings 2 while target cannot yet be verified from completed Innings 1 / REST. */
  chaseTargetUnknown: boolean;
  /** True when stream leads REST snapshot so uncertain batter/bowler/partnership fields are syncing. */
  creaseUpdating: boolean;
  isInningsCompleted: boolean;
  isMatchCompleted: boolean;
  isFreeHit: boolean;
  result: ScorecardMatchResult | null;
  activeInningsData: ScorecardInnings | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  currentBatters: ScorecardBatterRow[];
  currentBowler: ScorecardBowlerRow | null;
  currentPartnership: ScorecardPartnership | null;
  recentBalls: ReconcilableRecentBall[];
  homeCode: string;
  awayCode: string;
  battingCode: string;
  cleanTitle: string;
  /** True when the UI should immediately fetch a fresh REST snapshot (e.g. innings/cycle transition). */
  needsImmediateReconcile: boolean;
}

const MATCH_STATUS_RANK: Record<string, number> = {
  scheduled: 1,
  live: 2,
  completed: 3,
};

function inferOversPerInnings(snapshot: ReconcilableSnapshot): number {
  if (
    typeof snapshot.oversPerInnings === 'number' &&
    Number.isInteger(snapshot.oversPerInnings) &&
    snapshot.oversPerInnings > 0
  ) {
    return snapshot.oversPerInnings;
  }
  if (typeof snapshot.remainingLegalBalls === 'number' && snapshot.legalBalls >= 0) {
    const inferredBalls = snapshot.legalBalls + snapshot.remainingLegalBalls;
    if (inferredBalls > 0 && inferredBalls % 6 === 0) {
      return inferredBalls / 6;
    }
  }
  return 20;
}

function inferMaxWickets(
  snapshot: ReconcilableSnapshot,
  innings: ScorecardInnings | null | undefined,
): number {
  if (
    typeof snapshot.maxWickets === 'number' &&
    Number.isInteger(snapshot.maxWickets) &&
    snapshot.maxWickets > 0
  ) {
    return snapshot.maxWickets;
  }
  if (!innings) return 10;
  const squadCount = innings.batting.length + innings.yetToBat.length;
  return squadCount >= 2 ? Math.min(10, squadCount - 1) : 10;
}

function parseOversToLegalBalls(overs: string | undefined): number | null {
  if (!overs) return null;
  const parts = overs.split('.');
  const w = Number.parseInt(parts[0] ?? '', 10);
  const b = Number.parseInt(parts[1] ?? '0', 10);
  if (!Number.isFinite(w) || !Number.isFinite(b) || w < 0 || b < 0 || b > 5) return null;
  return w * 6 + b;
}

/**
 * Determines whether an incoming REST scorecard snapshot is at least as fresh as
 * the currently displayed snapshot without allowing delayed same-seq or prior-cycle
 * responses to regress innings, match status, or cycle state.
 */
export function shouldAcceptScorecardSnapshot<
  T extends Pick<
    ReconcilableSnapshot,
    'cycleId' | 'cycleNumber' | 'lastSeq' | 'inningsNumber' | 'status'
  >,
>(prev: T | null, incoming: T): boolean {
  if (!prev) return true;

  const prevCycle = prev.cycleId ?? null;
  const nextCycle = incoming.cycleId ?? null;
  if (prevCycle && nextCycle && prevCycle !== nextCycle) {
    if (typeof prev.cycleNumber === 'number' && typeof incoming.cycleNumber === 'number') {
      if (incoming.cycleNumber !== prev.cycleNumber) {
        return incoming.cycleNumber > prev.cycleNumber;
      }
    }
    if (incoming.lastSeq > prev.lastSeq) return true;
    if (incoming.lastSeq < prev.lastSeq) return false;
    return true;
  }

  if (incoming.lastSeq > prev.lastSeq) return true;
  if (incoming.lastSeq < prev.lastSeq) return false;

  // Same cycle and identical lastSeq: prefer higher inningsNumber (e.g., Innings 2 over Innings 1).
  const prevInnings = prev.inningsNumber ?? 1;
  const nextInnings = incoming.inningsNumber ?? 1;
  if (nextInnings !== prevInnings) {
    return nextInnings > prevInnings;
  }

  // Same cycle, lastSeq, and innings: prefer further lifecycle status (completed > live > scheduled).
  const prevRank = MATCH_STATUS_RANK[prev.status] ?? 0;
  const nextRank = MATCH_STATUS_RANK[incoming.status] ?? 0;
  return nextRank >= prevRank;
}

/**
 * Single pure reconciliation function guaranteeing that score, innings number,
 * overs, target, remaining balls, runs needed, chase progress, required run rate,
 * active batters, current bowler, partnership, free-hit pill, and recent balls
 * ALWAYS belong to one internally consistent (cycleId, inningsNumber, lastSeq) state.
 *
 * Specifically eliminates the innings-transition bug where Innings 1's final ball
 * (`seq = S, 179/8, inningsNumber = 1`) was combined with Innings 2's snapshot
 * target (`targetRuns = 180, remainingLegalBalls = 120`) to display `179/8 — Need 1 off 120`.
 */
export function reconcileLiveMatchState(input: {
  snapshot: ReconcilableSnapshot | null;
  streamBalls: readonly BallWsMessage[];
  streamLastSeq: number;
  streamLatestBall: BallWsMessage | null;
  maxRecentBalls?: number;
}): ReconciledLiveMatchState {
  const { snapshot, streamBalls, streamLastSeq, streamLatestBall } = input;
  const maxRecentBalls = input.maxRecentBalls ?? 12;

  if (!snapshot) {
    return {
      source: 'empty',
      cycleId: null,
      lastSeq: streamLastSeq,
      recoveryCursorSeq: streamLastSeq,
      inningsNumber: 1,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      oversPerInnings: 20,
      remainingLegalBalls: 120,
      targetRuns: null,
      runsNeeded: null,
      chaseProgress: null,
      requiredRunRate: null,
      chaseTargetUnknown: false,
      creaseUpdating: false,
      isInningsCompleted: false,
      isMatchCompleted: false,
      isFreeHit: false,
      result: null,
      activeInningsData: null,
      strikerId: null,
      nonStrikerId: null,
      currentBatters: [],
      currentBowler: null,
      currentPartnership: null,
      recentBalls: [],
      homeCode: 'T1',
      awayCode: 'T2',
      battingCode: 'T1',
      cleanTitle: 'Live Match',
      needsImmediateReconcile: false,
    };
  }

  const title = snapshot.title || 'Live Match';
  const teamParts = title.split(/\s+vs\.?\s+/i);
  const homeCode =
    snapshot.homeTeam?.shortCode ?? (teamParts[0]?.trim().slice(0, 3) || 'T1').toUpperCase();
  const awayCode =
    snapshot.awayTeam?.shortCode ?? (teamParts[1]?.trim().slice(0, 3) || 'T2').toUpperCase();
  const cleanTitle = title.replace(/\s*\(Simulated Demo\)\s*/i, '');

  const snapshotCycleId = snapshot.cycleId ?? null;
  const snapshotInningsNumber = snapshot.inningsNumber ?? 1;
  const oversPerInnings = inferOversPerInnings(snapshot);
  const maxLegalBalls = oversPerInnings * 6;

  const streamCycleId = streamLatestBall?.cycleId ?? null;
  const streamMatchesSnapshotCycle =
    !streamCycleId || !snapshotCycleId || streamCycleId === snapshotCycleId;
  const streamScore = streamLatestBall?.score;
  const streamInningsNumber = streamScore?.inningsNumber ?? streamLatestBall?.inningsNumber ?? null;

  // Pick ONE authoritative state source — never mix Innings 1 score with Innings 2 target.
  const canUseStreamScore = Boolean(
    streamMatchesSnapshotCycle &&
    streamScore &&
    streamLatestBall &&
    (streamLatestBall.seq > snapshot.lastSeq ||
      (streamLatestBall.seq === snapshot.lastSeq &&
        streamScore.inningsNumber > snapshotInningsNumber)),
  );

  const source: 'snapshot' | 'stream' = canUseStreamScore ? 'stream' : 'snapshot';
  const winningCycleId = source === 'stream' ? (streamCycleId ?? snapshotCycleId) : snapshotCycleId;
  const inningsNumber =
    source === 'stream' && streamScore ? streamScore.inningsNumber : snapshotInningsNumber;
  const totalRuns = source === 'stream' && streamScore ? streamScore.totalRuns : snapshot.totalRuns;
  const wickets = source === 'stream' && streamScore ? streamScore.wickets : snapshot.wickets;
  const legalBalls =
    source === 'stream' && streamScore
      ? typeof streamScore.legalBalls === 'number' && Number.isFinite(streamScore.legalBalls)
        ? streamScore.legalBalls
        : (parseOversToLegalBalls(streamScore.overs) ?? snapshot.legalBalls)
      : snapshot.legalBalls;
  const overs = source === 'stream' && streamScore ? streamScore.overs : snapshot.overs;
  const runRate = source === 'stream' && streamScore ? streamScore.runRate : snapshot.runRate;
  // Displayed score sequence matches strictly the winning authoritative state source.
  // Stream recovery cursor stays separate so scoreless replay frames never desync Ask/share pins.
  const lastSeq = source === 'stream' && streamLatestBall ? streamLatestBall.seq : snapshot.lastSeq;
  const recoveryCursorSeq = Math.max(
    snapshot.lastSeq,
    streamMatchesSnapshotCycle ? streamLastSeq : snapshot.lastSeq,
  );

  const firstInnings = snapshot.innings?.find((i) => i.inningsNumber === 1) ?? null;
  const matchedInnings = snapshot.innings?.find((i) => i.inningsNumber === inningsNumber) ?? null;

  // Only expose active innings arrays when they genuinely belong to the winning cycle & innings.
  const activeInningsData =
    streamMatchesSnapshotCycle || source === 'snapshot' ? matchedInnings : null;
  const maxWickets = inferMaxWickets(snapshot, activeInningsData);
  const remainingLegalBalls = Math.max(0, maxLegalBalls - legalBalls);

  // Target exists ONLY in Innings 2 and ONLY from authoritative target or verified completed Innings 1.
  // Never guess a target from a lagging in-progress first-innings score (e.g. 175 at 19.5 -> NOT 176!).
  const snapshotFirstInningsVerifiedDone =
    snapshotInningsNumber === 1 &&
    (snapshot.legalBalls >= maxLegalBalls || snapshot.wickets >= maxWickets);
  const targetRuns =
    inningsNumber === 2
      ? (snapshot.targetRuns ??
        matchedInnings?.targetRuns ??
        (firstInnings && firstInnings.status === 'completed'
          ? firstInnings.totalRuns + 1
          : snapshotFirstInningsVerifiedDone
            ? snapshot.totalRuns + 1
            : null))
      : null;
  const chaseTargetUnknown = inningsNumber === 2 && targetRuns === null;

  const isTargetReached = inningsNumber === 2 && targetRuns !== null && totalRuns >= targetRuns;
  const isBallsOrWicketsExhausted = legalBalls >= maxLegalBalls || wickets >= maxWickets;

  const isMatchCompleted =
    (source === 'snapshot' && (snapshot.status === 'completed' || Boolean(snapshot.result))) ||
    (inningsNumber === 2 && (isTargetReached || isBallsOrWicketsExhausted));

  const isInningsCompleted =
    isMatchCompleted ||
    (source === 'snapshot' && activeInningsData?.status === 'completed') ||
    isBallsOrWicketsExhausted;

  const result =
    source === 'snapshot' && streamMatchesSnapshotCycle
      ? (snapshot.result ?? null)
      : isMatchCompleted
        ? (snapshot.result ?? null)
        : null;

  const isActiveChase =
    inningsNumber === 2 &&
    targetRuns !== null &&
    !isInningsCompleted &&
    !isMatchCompleted &&
    !result;

  const runsNeeded = isActiveChase && totalRuns < targetRuns ? targetRuns - totalRuns : null;
  const chaseProgress =
    inningsNumber === 2 && targetRuns !== null && targetRuns > 0
      ? Math.min(100, Math.round((totalRuns / targetRuns) * 100))
      : null;
  const requiredRunRate =
    isActiveChase && runsNeeded !== null && remainingLegalBalls > 0
      ? calculateRequiredRunRate(targetRuns, totalRuns, remainingLegalBalls)
      : null;

  // Free hit applies only if the winning state is a live delivery matching the latest ball's innings/cycle.
  const latestBallMatchesWinningState = Boolean(
    streamMatchesSnapshotCycle &&
    streamLatestBall &&
    streamInningsNumber === inningsNumber &&
    (source === 'stream' || streamLatestBall.seq === snapshot.lastSeq),
  );
  const isFreeHit = Boolean(
    latestBallMatchesWinningState && !isInningsCompleted && streamLatestBall?.freeHitDelivery,
  );

  // Active crease state: clear strictly when innings is completed, REST hasn't loaded the new innings,
  // OR stream leads REST snapshot so uncertain batter/bowler/partnership fields never show stale data.
  const ballsAhead =
    source === 'stream' && inningsNumber === snapshotInningsNumber
      ? streamBalls.filter(
          (b) =>
            b.seq > snapshot.lastSeq &&
            b.inningsNumber === inningsNumber &&
            (!winningCycleId || !b.cycleId || b.cycleId === winningCycleId),
        )
      : [];
  const hasUnreconciledCreaseDelta =
    source === 'stream' &&
    inningsNumber === snapshotInningsNumber &&
    (lastSeq > snapshot.lastSeq ||
      totalRuns !== snapshot.totalRuns ||
      wickets !== snapshot.wickets ||
      legalBalls !== snapshot.legalBalls ||
      ballsAhead.length > 0);
  const hasUrgentCreaseEvent =
    hasUnreconciledCreaseDelta &&
    (wickets > snapshot.wickets ||
      ballsAhead.some((b) => b.isWicket) ||
      (legalBalls > 0 && legalBalls % 6 === 0) ||
      Math.floor(legalBalls / 6) !== Math.floor(snapshot.legalBalls / 6) ||
      ballsAhead.some(
        (b) =>
          Boolean(b.bowlerId) &&
          Boolean(activeInningsData?.currentBowlerId) &&
          b.bowlerId !== activeInningsData?.currentBowlerId,
      ));

  const isInningsLive = Boolean(
    activeInningsData && activeInningsData.status === 'live' && !isInningsCompleted,
  );
  const creaseUpdating = Boolean(isInningsLive && hasUnreconciledCreaseDelta);
  const strikerId =
    isInningsLive && !hasUnreconciledCreaseDelta ? (activeInningsData?.strikerId ?? null) : null;
  const nonStrikerId =
    isInningsLive && !hasUnreconciledCreaseDelta ? (activeInningsData?.nonStrikerId ?? null) : null;

  let currentBatters: ScorecardBatterRow[] = [];
  if (activeInningsData && isInningsLive && !hasUnreconciledCreaseDelta) {
    const activeRows = activeInningsData.batting.filter((b) => b.status === 'batting');
    if (strikerId || nonStrikerId) {
      const ordered: ScorecardBatterRow[] = [];
      if (strikerId) {
        const s = activeRows.find((b) => b.playerId === strikerId);
        if (s) ordered.push(s);
      }
      if (nonStrikerId && nonStrikerId !== strikerId) {
        const ns = activeRows.find((b) => b.playerId === nonStrikerId);
        if (ns) ordered.push(ns);
      }
      currentBatters = ordered;
    } else {
      currentBatters = activeRows.slice(0, 2);
    }
  }

  // Never guess the next bowler when between overs, when stream leads REST, or when the innings has ended.
  const currentBowler =
    activeInningsData &&
    isInningsLive &&
    !hasUnreconciledCreaseDelta &&
    activeInningsData.currentBowlerId
      ? (activeInningsData.bowling.find((b) => b.playerId === activeInningsData.currentBowlerId) ??
        null)
      : null;

  // Never display a previous broken/stale partnership after a wicket, advancing delivery, or completion.
  const currentPartnership =
    activeInningsData && isInningsLive && !hasUnreconciledCreaseDelta
      ? (activeInningsData.partnerships.find((p) => p.isCurrent) ?? null)
      : null;

  // Keep recent delivery chips strictly aligned to winning cycle and innings (drop untagged prior-innings chips too).
  const mergedBalls = new Map<number, ReconcilableRecentBall>();
  for (const b of snapshot.recentBalls) {
    if (b.cycleId && winningCycleId && b.cycleId !== winningCycleId) continue;
    if (b.inningsNumber !== undefined && b.inningsNumber !== inningsNumber) continue;
    if (b.inningsNumber === undefined && inningsNumber !== snapshotInningsNumber) continue;
    if (
      inningsNumber === 2 &&
      legalBalls === 0 &&
      totalRuns === 0 &&
      b.inningsNumber === undefined
    ) {
      continue;
    }
    mergedBalls.set(b.seq, b);
  }
  for (const b of streamBalls) {
    if (winningCycleId && b.cycleId && b.cycleId !== winningCycleId) continue;
    if (b.inningsNumber !== inningsNumber) continue;
    mergedBalls.set(b.seq, b);
  }
  // A replay can advance the recovery cursor before its score arrives.
  const recentBalls = [...mergedBalls.values()]
    .filter((ball) => ball.seq <= lastSeq)
    .sort((a, b) => b.seq - a.seq)
    .slice(0, maxRecentBalls);

  const battingCode =
    activeInningsData?.battingTeam.shortCode ?? (inningsNumber === 2 ? awayCode : homeCode);

  const needsImmediateReconcile = Boolean(
    !streamMatchesSnapshotCycle ||
    (source === 'stream' && inningsNumber !== snapshotInningsNumber) ||
    chaseTargetUnknown ||
    hasUrgentCreaseEvent ||
    (inningsNumber === 1 && isInningsCompleted && snapshot.status === 'live') ||
    (inningsNumber === 2 && isMatchCompleted && snapshot.status !== 'completed'),
  );

  return {
    source,
    cycleId: winningCycleId,
    lastSeq,
    recoveryCursorSeq,
    inningsNumber,
    totalRuns,
    wickets,
    legalBalls,
    overs,
    runRate,
    oversPerInnings,
    remainingLegalBalls,
    targetRuns,
    runsNeeded,
    chaseProgress,
    requiredRunRate,
    chaseTargetUnknown,
    creaseUpdating,
    isInningsCompleted,
    isMatchCompleted,
    isFreeHit,
    result,
    activeInningsData,
    strikerId,
    nonStrikerId,
    currentBatters,
    currentBowler,
    currentPartnership,
    recentBalls,
    homeCode,
    awayCode,
    battingCode,
    cleanTitle,
    needsImmediateReconcile,
  };
}
