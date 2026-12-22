import { BOWLER_CREDITED_WICKETS, MILESTONE_THRESHOLDS } from './constants.js';
import { createEmptyBatterStats, createEmptyBowlerStats, createInningsState } from './match.js';
import { getRunsBucket } from './statistics.js';
import type {
  ApplyDeliveryResult,
  BatterStats,
  BowlerStats,
  CurrentOverState,
  DeliveryEventInput,
  DomainEvent,
  InningsState,
  MatchResult,
  MatchState,
} from './types.js';
import { isLegalExtra, validateDelivery } from './validation.js';

function determinePhysicalRuns(delivery: DeliveryEventInput): number {
  if (delivery.completedRuns !== undefined) {
    return delivery.completedRuns;
  }
  if (delivery.boundary === 'four' || delivery.boundary === 'six') {
    return 0;
  }
  if (delivery.extraType === 'none') {
    return delivery.batterRuns === 4 || delivery.batterRuns === 6 ? 0 : delivery.batterRuns;
  }
  if (delivery.extraType === 'no_ball') {
    if (delivery.secondaryExtraType === 'bye' || delivery.secondaryExtraType === 'leg_bye') {
      return delivery.secondaryExtraRuns ?? 0;
    }
    return delivery.batterRuns === 4 || delivery.batterRuns === 6 ? 0 : delivery.batterRuns;
  }
  if (delivery.extraType === 'wide') {
    // 1 wide penalty run is not a physical crossing; additional wide runs are.
    return Math.max(0, delivery.extraRuns - 1);
  }
  // bye / leg_bye: boundary 4/6 doesn't swap strike; otherwise extraRuns are physical crossings
  return delivery.extraRuns;
}

function buildMatchResult(
  config: MatchState['config'],
  first: InningsState,
  second: InningsState,
): MatchResult {
  const maxLegalBalls = config.oversPerInnings * config.ballsPerOver;
  const remainingBalls = Math.max(0, maxLegalBalls - second.legalBalls);

  if (second.totalRuns >= first.totalRuns + 1) {
    const wicketsRemaining = Math.max(0, config.maxWickets - second.wickets);
    return {
      type: 'wickets',
      winnerTeamId: second.battingTeamId,
      margin: wicketsRemaining,
      remainingBalls,
      summary: `Chasing team won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'} (${remainingBalls} ball${remainingBalls === 1 ? '' : 's'} remaining)`,
    };
  }

  if (second.totalRuns === first.totalRuns) {
    return {
      type: 'tie',
      winnerTeamId: null,
      margin: 0,
      remainingBalls,
      summary: 'Match tied',
    };
  }

  const runMargin = first.totalRuns - second.totalRuns;
  return {
    type: 'runs',
    winnerTeamId: first.battingTeamId,
    margin: runMargin,
    remainingBalls,
    summary: `Defending team won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
  };
}

/**
 * Pure, deterministic cricket delivery state transition.
 * Never mutates input state, never calls Date.now(), Math.random(), or I/O.
 */
export function applyDelivery(
  previousState: MatchState,
  delivery: DeliveryEventInput,
): ApplyDeliveryResult {
  validateDelivery(previousState, delivery);

  const prevInnings = previousState.currentInnings;
  const events: DomainEvent[] = [];

  const isLegal = isLegalExtra(delivery.extraType);
  const totalRunsOnBall = delivery.batterRuns + delivery.extraRuns;
  const isOverStart =
    prevInnings.currentOver.legalBalls === 0 && prevInnings.currentOver.deliveryEvents === 0;
  const overNumber = prevInnings.currentOver.overNumber;

  if (isOverStart) {
    events.push({
      type: 'OVER_STARTED',
      inningsNumber: prevInnings.inningsNumber,
      overNumber,
      bowlerId: delivery.bowlerId,
    });
  }

  events.push({
    type: 'BALL_RECORDED',
    inningsNumber: prevInnings.inningsNumber,
    overNumber,
    isLegal,
    totalRuns: totalRunsOnBall,
    isOverStart,
    ...(delivery.seq !== undefined ? { seq: delivery.seq } : {}),
  });

  // Extras accounting (separates no-ball penalty from secondary byes/leg-byes per MCC Laws)
  const secondaryExtraType =
    delivery.extraType === 'no_ball' ? (delivery.secondaryExtraType ?? 'none') : 'none';
  const secondaryExtraRuns =
    delivery.extraType === 'no_ball' ? (delivery.secondaryExtraRuns ?? 0) : 0;
  const noBallPenaltyRuns =
    delivery.extraType === 'no_ball' ? delivery.extraRuns - secondaryExtraRuns : 0;

  const extras = {
    total: prevInnings.extras.total + delivery.extraRuns,
    wides: prevInnings.extras.wides + (delivery.extraType === 'wide' ? delivery.extraRuns : 0),
    noBalls: prevInnings.extras.noBalls + noBallPenaltyRuns,
    byes:
      prevInnings.extras.byes +
      (delivery.extraType === 'bye' ? delivery.extraRuns : 0) +
      (secondaryExtraType === 'bye' ? secondaryExtraRuns : 0),
    legByes:
      prevInnings.extras.legByes +
      (delivery.extraType === 'leg_bye' ? delivery.extraRuns : 0) +
      (secondaryExtraType === 'leg_bye' ? secondaryExtraRuns : 0),
  };

  // Batter stats (immutable copy)
  const prevStriker: BatterStats =
    prevInnings.batters[delivery.strikerId] ?? createEmptyBatterStats(delivery.strikerId);
  const prevNonStriker: BatterStats =
    prevInnings.batters[delivery.nonStrikerId] ?? createEmptyBatterStats(delivery.nonStrikerId);

  // Wides do not count as balls faced by the batter; no-balls DO count as balls faced in T20.
  const strikerFacedBall = delivery.extraType !== 'wide';
  const isFour = delivery.boundary === 'four' || delivery.batterRuns === 4;
  const isSix = delivery.boundary === 'six' || delivery.batterRuns === 6;

  let nextStrikerStats: BatterStats = {
    ...prevStriker,
    runs: prevStriker.runs + delivery.batterRuns,
    ballsFaced: prevStriker.ballsFaced + (strikerFacedBall ? 1 : 0),
    fours: prevStriker.fours + (isFour && delivery.batterRuns >= 4 ? 1 : 0),
    sixes: prevStriker.sixes + (isSix && delivery.batterRuns === 6 ? 1 : 0),
  };
  let nextNonStrikerStats: BatterStats = { ...prevNonStriker };

  if (isFour && delivery.batterRuns === 4) {
    events.push({
      type: 'BOUNDARY',
      inningsNumber: prevInnings.inningsNumber,
      runs: 4,
      batterId: delivery.strikerId,
    });
  } else if (isSix && delivery.batterRuns === 6) {
    events.push({
      type: 'BOUNDARY',
      inningsNumber: prevInnings.inningsNumber,
      runs: 6,
      batterId: delivery.strikerId,
    });
    events.push({
      type: 'SIX',
      inningsNumber: prevInnings.inningsNumber,
      batterId: delivery.strikerId,
    });
  }

  for (const milestone of MILESTONE_THRESHOLDS) {
    if (prevStriker.runs < milestone && nextStrikerStats.runs >= milestone) {
      events.push({
        type: 'MILESTONE_REACHED',
        inningsNumber: prevInnings.inningsNumber,
        playerId: delivery.strikerId,
        milestone,
      });
    }
  }

  // Bowler runs conceded exclude byes and leg-byes (including secondary byes/leg-byes off a no-ball).
  const bowlerRunsOnBall =
    delivery.extraType === 'bye' || delivery.extraType === 'leg_bye'
      ? 0
      : totalRunsOnBall - secondaryExtraRuns;
  const bowlerCreditedWicket = Boolean(
    delivery.isWicket && delivery.wicketType && BOWLER_CREDITED_WICKETS.has(delivery.wicketType),
  );

  const prevBowler: BowlerStats =
    prevInnings.bowlers[delivery.bowlerId] ?? createEmptyBowlerStats(delivery.bowlerId);
  let nextBowlerStats: BowlerStats = {
    ...prevBowler,
    legalBalls: prevBowler.legalBalls + (isLegal ? 1 : 0),
    runsConceded: prevBowler.runsConceded + bowlerRunsOnBall,
    wickets: prevBowler.wickets + (bowlerCreditedWicket ? 1 : 0),
    wides: prevBowler.wides + (delivery.extraType === 'wide' ? 1 : 0),
    noBalls: prevBowler.noBalls + (delivery.extraType === 'no_ball' ? 1 : 0),
  };

  // Free hit state transitions
  let nextFreeHitActive = prevInnings.freeHitActive;
  if (delivery.extraType === 'no_ball') {
    nextFreeHitActive = true;
    events.push({
      type: 'FREE_HIT_AWARDED',
      inningsNumber: prevInnings.inningsNumber,
    });
  } else if (prevInnings.freeHitActive && isLegal) {
    nextFreeHitActive = false;
    events.push({
      type: 'FREE_HIT_CONSUMED',
      inningsNumber: prevInnings.inningsNumber,
    });
  }

  // Apply wicket dismissal
  const battersMap: Record<string, BatterStats> = {
    ...prevInnings.batters,
    [delivery.strikerId]: nextStrikerStats,
    [delivery.nonStrikerId]: nextNonStrikerStats,
  };

  let nextWickets = prevInnings.wickets;
  let nextBatterIndex = prevInnings.nextBatterIndex;
  let nextStrikerId = delivery.strikerId;
  let nextNonStrikerId = delivery.nonStrikerId;

  const physicalRuns = determinePhysicalRuns(delivery);
  const swapFromRuns = physicalRuns % 2 === 1;

  if (delivery.isWicket && delivery.wicketType && delivery.dismissedPlayerId) {
    nextWickets += 1;
    const isStrikerOut = delivery.dismissedPlayerId === delivery.strikerId;
    const updatedOutBatter: BatterStats = {
      ...(isStrikerOut ? nextStrikerStats : nextNonStrikerStats),
      status: 'out',
      dismissalType: delivery.wicketType,
      dismissedByBowlerId: bowlerCreditedWicket ? delivery.bowlerId : null,
    };
    if (isStrikerOut) nextStrikerStats = updatedOutBatter;
    else nextNonStrikerStats = updatedOutBatter;
    battersMap[delivery.dismissedPlayerId] = updatedOutBatter;

    events.push({
      type: 'WICKET',
      inningsNumber: prevInnings.inningsNumber,
      wicketType: delivery.wicketType,
      dismissedPlayerId: delivery.dismissedPlayerId,
      bowlerCredited: bowlerCreditedWicket,
    });

    if (nextWickets < previousState.config.maxWickets) {
      let incomingId: string | undefined = delivery.nextBatterId;
      if (!incomingId) {
        // Select first eligible batter not currently at the crease and not already dismissed,
        // so explicit nextBatterId choices earlier never permanently skip eligible batters.
        incomingId = prevInnings.battingOrder.find((playerId) => {
          if (playerId === delivery.strikerId || playerId === delivery.nonStrikerId) return false;
          const record = battersMap[playerId];
          return !record || record.status !== 'out';
        });
      }
      if (!incomingId) {
        throw new Error('No incoming batter available');
      }
      if (!battersMap[incomingId]) {
        battersMap[incomingId] = createEmptyBatterStats(incomingId);
      }
      nextBatterIndex = Math.max(
        nextBatterIndex,
        prevInnings.battingOrder.findIndex((playerId) => {
          if (
            playerId === incomingId ||
            playerId === delivery.strikerId ||
            playerId === delivery.nonStrikerId
          ) {
            return false;
          }
          const record = battersMap[playerId];
          return !record || record.status !== 'out';
        }),
      );

      if (isStrikerOut) {
        nextStrikerId = incomingId;
        if (delivery.battersCrossed && delivery.wicketType === 'run_out') {
          [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
        }
      } else {
        nextNonStrikerId = incomingId;
        if (delivery.battersCrossed && delivery.wicketType === 'run_out') {
          [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
        }
      }
    }
  } else if (swapFromRuns) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  // Over / innings accounting
  const nextTotalRuns = prevInnings.totalRuns + totalRunsOnBall;
  const nextBatterRunsTotal = prevInnings.batterRunsTotal + delivery.batterRuns;
  const nextLegalBalls = prevInnings.legalBalls + (isLegal ? 1 : 0);
  const nextTotalDeliveryEvents = prevInnings.totalDeliveryEvents + 1;

  const nextOverLegalBalls = prevInnings.currentOver.legalBalls + (isLegal ? 1 : 0);
  const nextOverDeliveryEvents = prevInnings.currentOver.deliveryEvents + 1;
  const nextOverRuns = prevInnings.currentOver.runs + totalRunsOnBall;
  const nextOverBowlerRuns = prevInnings.currentOver.bowlerRunsConceded + bowlerRunsOnBall;

  const maxLegalBalls = previousState.config.oversPerInnings * previousState.config.ballsPerOver;
  const targetChased = prevInnings.targetRuns !== null && nextTotalRuns >= prevInnings.targetRuns;
  const allOut = nextWickets >= previousState.config.maxWickets;
  const oversCompleted = nextLegalBalls >= maxLegalBalls;
  const overCompleted = nextOverLegalBalls >= previousState.config.ballsPerOver;

  let nextLastCompletedOverBowlerId = prevInnings.lastCompletedOverBowlerId;
  let nextCurrentOver: CurrentOverState = {
    overNumber,
    bowlerId: delivery.bowlerId,
    legalBalls: nextOverLegalBalls,
    deliveryEvents: nextOverDeliveryEvents,
    runs: nextOverRuns,
    bowlerRunsConceded: nextOverBowlerRuns,
  };

  if (overCompleted) {
    const isMaiden = nextOverBowlerRuns === 0;
    if (isMaiden) {
      nextBowlerStats = { ...nextBowlerStats, maidens: nextBowlerStats.maidens + 1 };
    }
    nextLastCompletedOverBowlerId = delivery.bowlerId;

    events.push({
      type: 'OVER_COMPLETED',
      inningsNumber: prevInnings.inningsNumber,
      overNumber,
      overRuns: nextOverRuns,
      bucket: getRunsBucket(nextOverRuns),
      isMaiden,
    });

    // End-of-over strike rotation
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];

    nextCurrentOver = {
      overNumber: overNumber + 1,
      bowlerId: null,
      legalBalls: 0,
      deliveryEvents: 0,
      runs: 0,
      bowlerRunsConceded: 0,
    };
  }

  const inningsCompleted = targetChased || allOut || oversCompleted;
  const completionReason = targetChased
    ? 'target_chased'
    : allOut
      ? 'all_out'
      : oversCompleted
        ? 'overs_completed'
        : null;

  const updatedInnings: InningsState = {
    ...prevInnings,
    totalRuns: nextTotalRuns,
    batterRunsTotal: nextBatterRunsTotal,
    extras,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    totalDeliveryEvents: nextTotalDeliveryEvents,
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    currentBowlerId: overCompleted ? null : delivery.bowlerId,
    lastCompletedOverBowlerId: nextLastCompletedOverBowlerId,
    nextBatterIndex,
    freeHitActive: nextFreeHitActive,
    currentOver: nextCurrentOver,
    batters: battersMap,
    bowlers: {
      ...prevInnings.bowlers,
      [delivery.bowlerId]: nextBowlerStats,
    },
    completed: inningsCompleted,
    completionReason,
  };

  const nextLastSeq = delivery.seq !== undefined ? delivery.seq : previousState.lastSeq;

  if (!inningsCompleted) {
    return {
      state: {
        ...previousState,
        lastSeq: nextLastSeq,
        currentInnings: updatedInnings,
      },
      events,
    };
  }

  events.push({
    type: 'INNINGS_COMPLETED',
    inningsNumber: updatedInnings.inningsNumber,
    totalRuns: updatedInnings.totalRuns,
    wickets: updatedInnings.wickets,
    legalBalls: updatedInnings.legalBalls,
    reason: completionReason ?? 'overs_completed',
  });

  if (updatedInnings.inningsNumber === 1) {
    const targetRuns = updatedInnings.totalRuns + 1;
    const secondInnings = createInningsState({
      inningsNumber: 2,
      battingTeamId: previousState.config.awayTeamId,
      bowlingTeamId: previousState.config.homeTeamId,
      battingOrder: previousState.config.awayPlayerIds,
      bowlingSquad: previousState.config.homePlayerIds,
      targetRuns,
    });

    events.push({
      type: 'TARGET_SET',
      targetRuns,
      chasingTeamId: secondInnings.battingTeamId,
    });

    return {
      state: {
        ...previousState,
        phase: 'in_progress',
        lastSeq: nextLastSeq,
        firstInnings: updatedInnings,
        currentInnings: secondInnings,
      },
      events,
    };
  }

  const first = previousState.firstInnings;
  if (!first) {
    throw new Error('First innings state missing at end of match');
  }

  const result = buildMatchResult(previousState.config, first, updatedInnings);
  events.push({ type: 'MATCH_COMPLETED', result });

  return {
    state: {
      ...previousState,
      phase: 'completed',
      lastSeq: nextLastSeq,
      secondInnings: updatedInnings,
      currentInnings: updatedInnings,
      result,
    },
    events,
  };
}
