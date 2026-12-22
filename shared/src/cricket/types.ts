export type ExtraType = 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';

export type SecondaryExtraType = 'none' | 'bye' | 'leg_bye';

export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped' | 'hit_wicket';

export type BoundaryType = 'none' | 'four' | 'six';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type MatchPhase = 'in_progress' | 'innings_break' | 'completed';

export type BatterStatus = 'not_out' | 'out';

export type MatchResultType = 'runs' | 'wickets' | 'tie';

export interface MatchConfig {
  readonly matchId: string;
  readonly oversPerInnings: number;
  readonly ballsPerOver: number;
  readonly maxWickets: number;
  readonly maxOversPerBowler: number;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly homePlayerIds: readonly string[];
  readonly awayPlayerIds: readonly string[];
}

export interface DeliveryEventInput {
  /** Optional strictly increasing sequence number for replay continuity checks. */
  readonly seq?: number;
  readonly strikerId: string;
  readonly nonStrikerId: string;
  readonly bowlerId: string;
  /** Runs scored off the bat (must be 0 for wide/bye/leg_bye). */
  readonly batterRuns: number;
  /** Extra type; 'no_ball' overrides 'wide' when both are conceptually triggered. */
  readonly extraType: ExtraType;
  /** Total extra runs (penalty + additional extras). For wide: >= 1; for no_ball: >= 1. */
  readonly extraRuns: number;
  /** Optional secondary extra off a no-ball (e.g., no-ball + bye or no-ball + leg-bye). */
  readonly secondaryExtraType?: SecondaryExtraType;
  /** Runs from secondaryExtraType off a no-ball. Must satisfy extraRuns === 1 + secondaryExtraRuns. */
  readonly secondaryExtraRuns?: number;
  /** Explicit physical runs completed by batters running between wickets (excludes penalty extras & boundaries). */
  readonly completedRuns?: number;
  readonly boundary?: BoundaryType;
  readonly isWicket?: boolean;
  readonly wicketType?: WicketType;
  readonly dismissedPlayerId?: string;
  /** Set when batters crossed before a caught/run-out dismissal if applicable. */
  readonly battersCrossed?: boolean;
  /** Explicit next batter ID when a wicket falls and innings continues. */
  readonly nextBatterId?: string;
}

export interface BatterStats {
  readonly playerId: string;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly status: BatterStatus;
  readonly dismissalType: WicketType | null;
  readonly dismissedByBowlerId: string | null;
}

export interface BowlerStats {
  readonly playerId: string;
  readonly legalBalls: number;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly maidens: number;
  readonly wides: number;
  readonly noBalls: number;
}

export interface ExtrasBreakdown {
  readonly total: number;
  readonly wides: number;
  readonly noBalls: number;
  readonly byes: number;
  readonly legByes: number;
}

export interface CurrentOverState {
  /** 0-indexed over number (0 = 1st over). */
  readonly overNumber: number;
  readonly bowlerId: string | null;
  readonly legalBalls: number;
  readonly deliveryEvents: number;
  readonly runs: number;
  readonly bowlerRunsConceded: number;
}

export interface InningsState {
  readonly inningsNumber: 1 | 2;
  readonly battingTeamId: string;
  readonly bowlingTeamId: string;
  readonly battingOrder: readonly string[];
  readonly bowlingSquad: readonly string[];
  readonly totalRuns: number;
  readonly batterRunsTotal: number;
  readonly extras: ExtrasBreakdown;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly totalDeliveryEvents: number;
  readonly strikerId: string;
  readonly nonStrikerId: string;
  readonly currentBowlerId: string | null;
  readonly lastCompletedOverBowlerId: string | null;
  readonly nextBatterIndex: number;
  readonly freeHitActive: boolean;
  readonly currentOver: CurrentOverState;
  readonly batters: Readonly<Record<string, BatterStats>>;
  readonly bowlers: Readonly<Record<string, BowlerStats>>;
  readonly targetRuns: number | null;
  readonly completed: boolean;
  readonly completionReason: 'all_out' | 'overs_completed' | 'target_chased' | null;
}

export interface MatchResult {
  readonly type: MatchResultType;
  readonly winnerTeamId: string | null;
  readonly margin: number;
  readonly remainingBalls: number;
  readonly summary: string;
}

export interface MatchState {
  readonly config: MatchConfig;
  readonly phase: MatchPhase;
  readonly lastSeq: number | null;
  readonly currentInnings: InningsState;
  readonly firstInnings: InningsState | null;
  readonly secondInnings: InningsState | null;
  readonly result: MatchResult | null;
}

export type DomainEvent =
  | {
      readonly type: 'BALL_RECORDED';
      readonly inningsNumber: 1 | 2;
      readonly overNumber: number;
      readonly isLegal: boolean;
      readonly totalRuns: number;
      readonly isOverStart: boolean;
      readonly seq?: number;
    }
  | {
      readonly type: 'BOUNDARY';
      readonly inningsNumber: 1 | 2;
      readonly runs: 4 | 6;
      readonly batterId: string;
    }
  | {
      readonly type: 'SIX';
      readonly inningsNumber: 1 | 2;
      readonly batterId: string;
    }
  | {
      readonly type: 'WICKET';
      readonly inningsNumber: 1 | 2;
      readonly wicketType: WicketType;
      readonly dismissedPlayerId: string;
      readonly bowlerCredited: boolean;
    }
  | {
      readonly type: 'FREE_HIT_AWARDED';
      readonly inningsNumber: 1 | 2;
    }
  | {
      readonly type: 'FREE_HIT_CONSUMED';
      readonly inningsNumber: 1 | 2;
    }
  | {
      readonly type: 'OVER_STARTED';
      readonly inningsNumber: 1 | 2;
      readonly overNumber: number;
      readonly bowlerId: string;
    }
  | {
      readonly type: 'OVER_COMPLETED';
      readonly inningsNumber: 1 | 2;
      readonly overNumber: number;
      readonly overRuns: number;
      readonly bucket: PredictionBucket;
      readonly isMaiden: boolean;
    }
  | {
      readonly type: 'INNINGS_COMPLETED';
      readonly inningsNumber: 1 | 2;
      readonly totalRuns: number;
      readonly wickets: number;
      readonly legalBalls: number;
      readonly reason: 'all_out' | 'overs_completed' | 'target_chased';
    }
  | {
      readonly type: 'TARGET_SET';
      readonly targetRuns: number;
      readonly chasingTeamId: string;
    }
  | {
      readonly type: 'MATCH_COMPLETED';
      readonly result: MatchResult;
    }
  | {
      readonly type: 'MILESTONE_REACHED';
      readonly inningsNumber: 1 | 2;
      readonly playerId: string;
      readonly milestone: 50 | 100 | 150 | 200;
    };

export interface ApplyDeliveryResult {
  readonly state: MatchState;
  readonly events: readonly DomainEvent[];
}
