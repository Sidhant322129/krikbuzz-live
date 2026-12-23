import {
  calculateEconomy,
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
} from './cricket/statistics.js';
import type {
  ExtraType,
  MatchResultType,
  SecondaryExtraType,
  WicketType,
} from './cricket/types.js';

export type PlayerRole = 'batter' | 'bowler' | 'all_rounder' | 'wicket_keeper';

export interface ScorecardTeamInfo {
  id: string;
  shortCode: string;
  name: string;
  primaryColor: string;
}

export interface ScorecardPlayerRef {
  playerId: string;
  name: string;
  role: PlayerRole;
  jerseyNumber: number;
}

export interface ScorecardBatterRow {
  playerId: string;
  name: string;
  role: PlayerRole;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  status: 'batting' | 'not_out' | 'out';
  dismissalText: string;
}

export interface ScorecardBowlerRow {
  playerId: string;
  name: string;
  role: PlayerRole;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface ScorecardExtras {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface ScorecardFallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  playerId: string;
  playerName: string;
  dismissalType: WicketType;
  seq: number;
}

export interface ScorecardPartnership {
  wicketNumber: number;
  batter1Id: string;
  batter1Name: string;
  batter2Id: string;
  batter2Name: string;
  runs: number;
  balls: number;
  isCurrent: boolean;
}

export interface ScorecardReconciliation {
  batterRuns: number;
  extrasTotal: number;
  computedTotal: number;
  matchesTotal: boolean;
}

export interface ScorecardOverSummary {
  overNumber: number;
  runs: number;
  cumulativeRuns: number;
  wickets: number;
  cumulativeWickets: number;
  legalBalls: number;
  runRate: number;
  boundaries?: number;
  extras?: number;
  momentumRuns?: number;
}

export interface ScorecardInnings {
  inningsNumber: 1 | 2;
  status: 'pending' | 'live' | 'completed';
  battingTeam: ScorecardTeamInfo;
  bowlingTeam: ScorecardTeamInfo;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  targetRuns: number | null;
  extras: ScorecardExtras;
  batting: ScorecardBatterRow[];
  yetToBat: ScorecardPlayerRef[];
  bowling: ScorecardBowlerRow[];
  fallOfWickets: ScorecardFallOfWicket[];
  partnerships: ScorecardPartnership[];
  overSummaries?: ScorecardOverSummary[];
  reconciliation: ScorecardReconciliation;
}

export interface ScorecardMatchResult {
  type: MatchResultType;
  winnerTeamId: string | null;
  winnerShortCode: string | null;
  margin: number;
  remainingBalls: number;
  summary: string;
}

export interface ScorecardBallInput {
  seq: number;
  overNumber: number;
  deliveryIndex: number;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  secondaryExtraType: SecondaryExtraType;
  secondaryExtraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayerId: string | null;
  isLegalDelivery: boolean;
}

export interface BuildScorecardInningsInput {
  inningsNumber: 1 | 2;
  status: 'pending' | 'live' | 'completed';
  battingTeam: ScorecardTeamInfo;
  bowlingTeam: ScorecardTeamInfo;
  battingSquad: readonly ScorecardPlayerRef[];
  bowlingSquad: readonly ScorecardPlayerRef[];
  persistedTotalRuns: number;
  persistedWickets: number;
  persistedLegalBalls: number;
  targetRuns: number | null;
  balls: readonly ScorecardBallInput[];
  ballsPerOver?: number;
}

function formatDismissalText(wicketType: WicketType | null, bowlerName: string): string {
  switch (wicketType) {
    case 'bowled':
      return `b ${bowlerName}`;
    case 'caught':
      return `c (fielder not recorded) b ${bowlerName}`;
    case 'lbw':
      return `lbw b ${bowlerName}`;
    case 'stumped':
      return `st (keeper not recorded) b ${bowlerName}`;
    case 'hit_wicket':
      return `hit wicket b ${bowlerName}`;
    case 'run_out':
      return 'run out';
    default:
      return 'out';
  }
}

function bowlerCreditsWicket(wicketType: WicketType | null): boolean {
  return wicketType !== null && wicketType !== 'run_out';
}

/**
 * Pure, deterministic scorecard builder for one innings within one match cycle.
 * Computes MCC-compliant batting, bowling, extras, fall of wickets, partnerships,
 * and reconciliation strictly from the supplied ordered deliveries.
 */
export function buildScorecardInnings(input: BuildScorecardInningsInput): ScorecardInnings {
  const ballsPerOver = input.ballsPerOver ?? 6;
  const battingMap = new Map<string, ScorecardPlayerRef>();
  for (const p of input.battingSquad) battingMap.set(p.playerId, p);
  const bowlingMap = new Map<string, ScorecardPlayerRef>();
  for (const p of input.bowlingSquad) bowlingMap.set(p.playerId, p);

  const playerName = (id: string): string =>
    battingMap.get(id)?.name ?? bowlingMap.get(id)?.name ?? 'Unknown';
  const playerRole = (id: string): PlayerRole =>
    battingMap.get(id)?.role ?? bowlingMap.get(id)?.role ?? 'batter';

  interface MutableBatter {
    playerId: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    isOut: boolean;
    dismissalText: string;
  }

  interface MutableBowler {
    playerId: string;
    legalBalls: number;
    runsConceded: number;
    wickets: number;
    maidens: number;
    wides: number;
    noBalls: number;
  }

  const batters = new Map<string, MutableBatter>();
  const batterOrder: string[] = [];
  const bowlers = new Map<string, MutableBowler>();
  const bowlerOrder: string[] = [];

  const ensureBatter = (id: string): MutableBatter => {
    let entry = batters.get(id);
    if (!entry) {
      entry = {
        playerId: id,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissalText: 'not out',
      };
      batters.set(id, entry);
      batterOrder.push(id);
    }
    return entry;
  };

  const ensureBowler = (id: string): MutableBowler => {
    let entry = bowlers.get(id);
    if (!entry) {
      entry = {
        playerId: id,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        maidens: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlers.set(id, entry);
      bowlerOrder.push(id);
    }
    return entry;
  };

  const extras: ScorecardExtras = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  let batterRunsTotal = 0;
  let runningScore = 0;
  let runningLegalBalls = 0;
  let wicketCount = 0;

  const fallOfWickets: ScorecardFallOfWicket[] = [];
  const partnerships: ScorecardPartnership[] = [];

  let activePartner1: string | null = null;
  let activePartner2: string | null = null;
  let partnershipRuns = 0;
  let partnershipBalls = 0;

  // Track bowler runs & legal deliveries per over for exact maiden calculation + over-by-over charts.
  const overTracker = new Map<
    number,
    {
      bowlerId: string;
      legalBalls: number;
      bowlerRuns: number;
      totalRuns: number;
      wickets: number;
      boundaries: number;
      extras: number;
    }
  >();

  // Rolling window of last 12 legal deliveries (including intervening extras) for momentum per over.
  const momentumQueue: Array<{ totalRuns: number; isLegal: boolean }> = [];
  let legalInWindow = 0;
  let runsInWindow = 0;
  const momentumByOver = new Map<number, number>();

  const orderedBalls = [...input.balls].sort((a, b) => a.seq - b.seq);

  for (const ball of orderedBalls) {
    const striker = ensureBatter(ball.strikerId);
    ensureBatter(ball.nonStrikerId);
    const bowler = ensureBowler(ball.bowlerId);

    if (activePartner1 === null || activePartner2 === null) {
      activePartner1 = ball.strikerId;
      activePartner2 = ball.nonStrikerId;
    }

    // Batter runs & balls faced (wides do not count as a ball faced by the batter)
    batterRunsTotal += ball.batterRuns;
    striker.runs += ball.batterRuns;
    if (ball.batterRuns === 4) striker.fours += 1;
    if (ball.batterRuns === 6) striker.sixes += 1;
    if (ball.extraType !== 'wide') {
      striker.ballsFaced += 1;
    }

    // Extras breakdown & bowler runs conceded (MCC Laws)
    let bowlerBallRuns = 0;
    if (ball.extraType === 'wide') {
      extras.wides += ball.extraRuns;
      extras.total += ball.extraRuns;
      bowler.wides += ball.extraRuns;
      bowlerBallRuns = ball.extraRuns;
    } else if (ball.extraType === 'no_ball') {
      const secondaryRuns =
        ball.secondaryExtraType === 'bye' || ball.secondaryExtraType === 'leg_bye'
          ? ball.secondaryExtraRuns
          : 0;
      const noBallPenalty = Math.max(0, ball.extraRuns - secondaryRuns);
      extras.noBalls += noBallPenalty;
      if (ball.secondaryExtraType === 'bye') {
        extras.byes += secondaryRuns;
      } else if (ball.secondaryExtraType === 'leg_bye') {
        extras.legByes += secondaryRuns;
      }
      extras.total += ball.extraRuns;
      bowler.noBalls += noBallPenalty;
      // Byes / leg-byes off a no-ball are NOT charged to the bowler.
      bowlerBallRuns = ball.batterRuns + noBallPenalty;
    } else if (ball.extraType === 'bye') {
      extras.byes += ball.extraRuns;
      extras.total += ball.extraRuns;
      bowlerBallRuns = 0;
    } else if (ball.extraType === 'leg_bye') {
      extras.legByes += ball.extraRuns;
      extras.total += ball.extraRuns;
      bowlerBallRuns = 0;
    } else {
      bowlerBallRuns = ball.batterRuns;
    }

    bowler.runsConceded += bowlerBallRuns;
    if (ball.isLegalDelivery) {
      bowler.legalBalls += 1;
      runningLegalBalls += 1;
      partnershipBalls += 1;
    }

    runningScore += ball.totalRuns;
    partnershipRuns += ball.totalRuns;

    const overStat = overTracker.get(ball.overNumber) ?? {
      bowlerId: ball.bowlerId,
      legalBalls: 0,
      bowlerRuns: 0,
      totalRuns: 0,
      wickets: 0,
      boundaries: 0,
      extras: 0,
    };
    overStat.bowlerRuns += bowlerBallRuns;
    overStat.totalRuns += ball.totalRuns;
    if (ball.batterRuns === 4 || ball.batterRuns === 6) {
      overStat.boundaries += 1;
    }
    if (ball.extraRuns > 0) {
      overStat.extras += ball.extraRuns;
    }
    if (ball.isWicket) {
      overStat.wickets += 1;
    }
    if (ball.isLegalDelivery) {
      overStat.legalBalls += 1;
    }
    overTracker.set(ball.overNumber, overStat);

    // Update rolling 12-legal-ball momentum window (extras contribute runs without consuming a slot).
    momentumQueue.push({ totalRuns: ball.totalRuns, isLegal: ball.isLegalDelivery });
    runsInWindow += ball.totalRuns;
    if (ball.isLegalDelivery) {
      legalInWindow += 1;
      while (legalInWindow > 12 && momentumQueue.length > 0) {
        const dropped = momentumQueue.shift()!;
        runsInWindow -= dropped.totalRuns;
        if (dropped.isLegal) legalInWindow -= 1;
      }
    }
    momentumByOver.set(ball.overNumber, runsInWindow);

    if (ball.isWicket) {
      wicketCount += 1;
      const dismissedId = ball.dismissedPlayerId ?? ball.strikerId;
      const dismissedBatter = ensureBatter(dismissedId);
      dismissedBatter.isOut = true;
      dismissedBatter.dismissalText = formatDismissalText(
        ball.wicketType,
        playerName(ball.bowlerId),
      );

      if (bowlerCreditsWicket(ball.wicketType)) {
        bowler.wickets += 1;
      }

      fallOfWickets.push({
        wicketNumber: wicketCount,
        score: runningScore,
        overs: formatOvers(runningLegalBalls, ballsPerOver),
        playerId: dismissedId,
        playerName: playerName(dismissedId),
        dismissalType: ball.wicketType ?? 'bowled',
        seq: ball.seq,
      });

      partnerships.push({
        wicketNumber: wicketCount,
        batter1Id: activePartner1,
        batter1Name: playerName(activePartner1),
        batter2Id: activePartner2,
        batter2Name: playerName(activePartner2),
        runs: partnershipRuns,
        balls: partnershipBalls,
        isCurrent: false,
      });

      // Reset partnership for incoming batter pair on next delivery.
      activePartner1 = null;
      activePartner2 = null;
      partnershipRuns = 0;
      partnershipBalls = 0;
    }
  }

  // Maiden overs: only completed overs with zero bowler runs conceded.
  for (const stat of overTracker.values()) {
    if (stat.legalBalls === ballsPerOver && stat.bowlerRuns === 0) {
      const b = bowlers.get(stat.bowlerId);
      if (b) b.maidens += 1;
    }
  }

  // Include current unbroken partnership if any deliveries occurred after last wicket.
  if (
    activePartner1 !== null &&
    activePartner2 !== null &&
    (partnershipRuns > 0 || partnershipBalls > 0 || orderedBalls.length > 0)
  ) {
    partnerships.push({
      wicketNumber: wicketCount + 1,
      batter1Id: activePartner1,
      batter1Name: playerName(activePartner1),
      batter2Id: activePartner2,
      batter2Name: playerName(activePartner2),
      runs: partnershipRuns,
      balls: partnershipBalls,
      isCurrent: input.status === 'live',
    });
  }

  const lastBall = orderedBalls.length > 0 ? orderedBalls[orderedBalls.length - 1] : null;
  const activeIds = new Set<string>();
  if (input.status === 'live' && lastBall) {
    if (!batters.get(lastBall.strikerId)?.isOut) activeIds.add(lastBall.strikerId);
    if (!batters.get(lastBall.nonStrikerId)?.isOut) activeIds.add(lastBall.nonStrikerId);
  }

  const batting: ScorecardBatterRow[] = batterOrder.map((id) => {
    const b = batters.get(id)!;
    const isBatting = !b.isOut && activeIds.has(id);
    return {
      playerId: id,
      name: playerName(id),
      role: playerRole(id),
      runs: b.runs,
      ballsFaced: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: calculateStrikeRate(b.runs, b.ballsFaced),
      status: b.isOut ? 'out' : isBatting ? 'batting' : 'not_out',
      dismissalText: b.isOut ? b.dismissalText : isBatting ? 'batting' : 'not out',
    };
  });

  const battedSet = new Set(batterOrder);
  const yetToBat = input.battingSquad.filter((p) => !battedSet.has(p.playerId));

  const bowling: ScorecardBowlerRow[] = bowlerOrder.map((id) => {
    const bw = bowlers.get(id)!;
    return {
      playerId: id,
      name: playerName(id),
      role: playerRole(id),
      legalBalls: bw.legalBalls,
      overs: formatOvers(bw.legalBalls, ballsPerOver),
      maidens: bw.maidens,
      runsConceded: bw.runsConceded,
      wickets: bw.wickets,
      economy: calculateEconomy(bw.runsConceded, bw.legalBalls, ballsPerOver),
      wides: bw.wides,
      noBalls: bw.noBalls,
    };
  });

  const totalRuns = orderedBalls.length > 0 ? runningScore : input.persistedTotalRuns;
  const legalBalls = orderedBalls.length > 0 ? runningLegalBalls : input.persistedLegalBalls;
  const wickets = orderedBalls.length > 0 ? wicketCount : input.persistedWickets;
  const computedTotal = batterRunsTotal + extras.total;

  // Build sorted over-by-over cumulative summaries for Worm & Manhattan charts.
  const overSummaries: ScorecardOverSummary[] = [];
  let cumRuns = 0;
  let cumWickets = 0;
  let cumBalls = 0;
  const sortedOvers = [...overTracker.entries()].sort((a, b) => a[0] - b[0]);
  for (const [overNumber, stat] of sortedOvers) {
    cumRuns += stat.totalRuns;
    cumWickets += stat.wickets;
    cumBalls += stat.legalBalls;
    overSummaries.push({
      overNumber,
      runs: stat.totalRuns,
      cumulativeRuns: cumRuns,
      wickets: stat.wickets,
      cumulativeWickets: cumWickets,
      legalBalls: stat.legalBalls,
      runRate: calculateRunRate(cumRuns, cumBalls, ballsPerOver),
      boundaries: stat.boundaries,
      extras: stat.extras,
      momentumRuns: momentumByOver.get(overNumber) ?? stat.totalRuns,
    });
  }

  return {
    inningsNumber: input.inningsNumber,
    status: input.status,
    battingTeam: input.battingTeam,
    bowlingTeam: input.bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls, ballsPerOver),
    runRate: calculateRunRate(totalRuns, legalBalls, ballsPerOver),
    targetRuns: input.targetRuns,
    extras,
    batting,
    yetToBat,
    bowling,
    fallOfWickets,
    partnerships,
    overSummaries,
    reconciliation: {
      batterRuns: batterRunsTotal,
      extrasTotal: extras.total,
      computedTotal,
      matchesTotal: computedTotal === totalRuns,
    },
  };
}

/** Computes a verified match result from two completed (or chased) innings. */
export function computeScorecardResult(
  firstInnings: ScorecardInnings | undefined,
  secondInnings: ScorecardInnings | undefined,
  oversPerInnings: number,
  ballsPerOver: number = 6,
  maxWickets: number = 10,
): ScorecardMatchResult | null {
  if (!firstInnings || !secondInnings) return null;
  if (secondInnings.status !== 'completed') return null;

  const totalBalls = oversPerInnings * ballsPerOver;
  const remainingBalls = Math.max(0, totalBalls - secondInnings.legalBalls);

  if (secondInnings.totalRuns > firstInnings.totalRuns) {
    const wicketsRemaining = Math.max(0, maxWickets - secondInnings.wickets);
    return {
      type: 'wickets',
      winnerTeamId: secondInnings.battingTeam.id,
      winnerShortCode: secondInnings.battingTeam.shortCode,
      margin: wicketsRemaining,
      remainingBalls,
      summary: `${secondInnings.battingTeam.shortCode} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'} (${remainingBalls} ball${remainingBalls === 1 ? '' : 's'} left)`,
    };
  }

  if (firstInnings.totalRuns > secondInnings.totalRuns) {
    const runMargin = firstInnings.totalRuns - secondInnings.totalRuns;
    return {
      type: 'runs',
      winnerTeamId: firstInnings.battingTeam.id,
      winnerShortCode: firstInnings.battingTeam.shortCode,
      margin: runMargin,
      remainingBalls,
      summary: `${firstInnings.battingTeam.shortCode} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
    };
  }

  return {
    type: 'tie',
    winnerTeamId: null,
    winnerShortCode: null,
    margin: 0,
    remainingBalls,
    summary: 'Match tied',
  };
}
