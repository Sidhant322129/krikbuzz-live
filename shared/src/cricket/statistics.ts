import type { PredictionBucket } from './types.js';
import { DEFAULT_BALLS_PER_OVER } from './constants.js';

/**
 * Formats legal deliveries into cricket overs notation using integer math only.
 * Example: 17 legal balls -> "2.5", 18 legal balls -> "3.0".
 */
export function formatOvers(
  legalBalls: number,
  ballsPerOver: number = DEFAULT_BALLS_PER_OVER,
): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new Error('legalBalls must be a non-negative integer');
  }
  const completedOvers = Math.floor(legalBalls / ballsPerOver);
  const ballsInCurrentOver = legalBalls % ballsPerOver;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/** Current run rate: (totalRuns * ballsPerOver) / legalBalls. Returns 0 if legalBalls === 0. */
export function calculateRunRate(
  totalRuns: number,
  legalBalls: number,
  ballsPerOver: number = DEFAULT_BALLS_PER_OVER,
): number {
  if (legalBalls <= 0) return 0;
  return Number(((totalRuns * ballsPerOver) / legalBalls).toFixed(2));
}

/** Required run rate during a chase. Returns 0 if target met or no balls remaining. */
export function calculateRequiredRunRate(
  targetRuns: number,
  currentRuns: number,
  remainingLegalBalls: number,
  ballsPerOver: number = DEFAULT_BALLS_PER_OVER,
): number {
  const runsNeeded = targetRuns - currentRuns;
  if (runsNeeded <= 0) return 0;
  if (remainingLegalBalls <= 0) return 0;
  return Number(((runsNeeded * ballsPerOver) / remainingLegalBalls).toFixed(2));
}

/** Batter strike rate: (runs * 100) / ballsFaced. Returns 0 if ballsFaced === 0. */
export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Number(((runs * 100) / ballsFaced).toFixed(2));
}

/** Bowler economy rate: (runsConceded * ballsPerOver) / legalBalls. Returns 0 if legalBalls === 0. */
export function calculateEconomy(
  runsConceded: number,
  legalBalls: number,
  ballsPerOver: number = DEFAULT_BALLS_PER_OVER,
): number {
  if (legalBalls <= 0) return 0;
  return Number(((runsConceded * ballsPerOver) / legalBalls).toFixed(2));
}

/** Maps total runs scored in an over (including extras) to its prediction bucket. */
export function getRunsBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_INDEX: Readonly<Record<PredictionBucket, number>> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

/**
 * Prediction scoring:
 * - Exact match: 10 points
 * - Adjacent bucket: 3 points
 * - Otherwise: 0 points
 */
export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): 0 | 3 | 10 {
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actual]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}
