import type { WicketType } from './types.js';

export const DEFAULT_T20_OVERS = 20;
export const DEFAULT_BALLS_PER_OVER = 6;
export const DEFAULT_MAX_WICKETS = 10;
export const DEFAULT_MAX_OVERS_PER_BOWLER = 4;

/** Dismissals that are credited to the bowler's wickets column. */
export const BOWLER_CREDITED_WICKETS: ReadonlySet<WicketType> = new Set([
  'bowled',
  'caught',
  'lbw',
  'stumped',
  'hit_wicket',
]);

/** Dismissals illegal on a no-ball or a free hit. */
export const DISALLOWED_ON_NO_BALL_OR_FREE_HIT: ReadonlySet<WicketType> = new Set([
  'bowled',
  'caught',
  'lbw',
  'stumped',
  'hit_wicket',
]);

export const MILESTONE_THRESHOLDS: readonly (50 | 100 | 150 | 200)[] = [50, 100, 150, 200];

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
