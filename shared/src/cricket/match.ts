import {
  DEFAULT_BALLS_PER_OVER,
  DEFAULT_MAX_OVERS_PER_BOWLER,
  DEFAULT_MAX_WICKETS,
  DEFAULT_T20_OVERS,
} from './constants.js';
import type { BatterStats, BowlerStats, InningsState, MatchConfig, MatchState } from './types.js';

export function createEmptyBatterStats(playerId: string): BatterStats {
  return {
    playerId,
    runs: 0,
    ballsFaced: 0,
    fours: 0,
    sixes: 0,
    status: 'not_out',
    dismissalType: null,
    dismissedByBowlerId: null,
  };
}

export function createEmptyBowlerStats(playerId: string): BowlerStats {
  return {
    playerId,
    legalBalls: 0,
    runsConceded: 0,
    wickets: 0,
    maidens: 0,
    wides: 0,
    noBalls: 0,
  };
}

export function createInningsState(params: {
  inningsNumber: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  battingOrder: readonly string[];
  bowlingSquad: readonly string[];
  targetRuns: number | null;
}): InningsState {
  const strikerId = params.battingOrder[0];
  const nonStrikerId = params.battingOrder[1];
  if (!strikerId || !nonStrikerId) {
    throw new Error('Batting team must have at least 2 players');
  }
  if (strikerId === nonStrikerId) {
    throw new Error('Opening batters must be different players');
  }

  return {
    inningsNumber: params.inningsNumber,
    battingTeamId: params.battingTeamId,
    bowlingTeamId: params.bowlingTeamId,
    battingOrder: [...params.battingOrder],
    bowlingSquad: [...params.bowlingSquad],
    totalRuns: 0,
    batterRunsTotal: 0,
    extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    wickets: 0,
    legalBalls: 0,
    totalDeliveryEvents: 0,
    strikerId,
    nonStrikerId,
    currentBowlerId: null,
    lastCompletedOverBowlerId: null,
    nextBatterIndex: 2,
    freeHitActive: false,
    currentOver: {
      overNumber: 0,
      bowlerId: null,
      legalBalls: 0,
      deliveryEvents: 0,
      runs: 0,
      bowlerRunsConceded: 0,
    },
    batters: {
      [strikerId]: createEmptyBatterStats(strikerId),
      [nonStrikerId]: createEmptyBatterStats(nonStrikerId),
    },
    bowlers: {},
    targetRuns: params.targetRuns,
    completed: false,
    completionReason: null,
  };
}

export interface CreateMatchInput {
  matchId: string;
  homeTeamId: string;
  awayTeamId: string;
  homePlayerIds: readonly string[];
  awayPlayerIds: readonly string[];
  oversPerInnings?: number;
  ballsPerOver?: number;
  maxWickets?: number;
  maxOversPerBowler?: number;
}

export function createMatchState(input: CreateMatchInput): MatchState {
  if (input.homeTeamId === input.awayTeamId) {
    throw new Error('Home and away teams must be different');
  }
  if (input.homePlayerIds.length < 2 || input.awayPlayerIds.length < 2) {
    throw new Error('Each team must have at least 2 players');
  }

  const oversPerInnings = input.oversPerInnings ?? DEFAULT_T20_OVERS;
  const maxWickets =
    input.maxWickets ??
    Math.min(DEFAULT_MAX_WICKETS, input.homePlayerIds.length - 1, input.awayPlayerIds.length - 1);

  const config: MatchConfig = {
    matchId: input.matchId,
    oversPerInnings,
    ballsPerOver: input.ballsPerOver ?? DEFAULT_BALLS_PER_OVER,
    maxWickets,
    maxOversPerBowler:
      input.maxOversPerBowler ?? Math.min(DEFAULT_MAX_OVERS_PER_BOWLER, oversPerInnings),
    homeTeamId: input.homeTeamId,
    awayTeamId: input.awayTeamId,
    homePlayerIds: [...input.homePlayerIds],
    awayPlayerIds: [...input.awayPlayerIds],
  };

  const firstInnings = createInningsState({
    inningsNumber: 1,
    battingTeamId: config.homeTeamId,
    bowlingTeamId: config.awayTeamId,
    battingOrder: config.homePlayerIds,
    bowlingSquad: config.awayPlayerIds,
    targetRuns: null,
  });

  return {
    config,
    phase: 'in_progress',
    lastSeq: null,
    currentInnings: firstInnings,
    firstInnings: null,
    secondInnings: null,
    result: null,
  };
}
