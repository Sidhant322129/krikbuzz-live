import { z } from 'zod';
import { PREDICTION_BUCKETS } from './cricket/constants.js';

export const predictionBucketSchema = z.enum(PREDICTION_BUCKETS);

export const predictionStatusSchema = z.enum(['pending', 'locked', 'settled']);
export type PredictionStatus = z.infer<typeof predictionStatusSchema>;

export const createPredictionRequestSchema = z.strictObject({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z
    .number()
    .int('Over must be an integer')
    .min(0, 'Over must be zero-based and non-negative'),
  bucket: predictionBucketSchema,
});

export type CreatePredictionRequest = z.infer<typeof createPredictionRequestSchema>;

export interface PredictionRecord {
  readonly id: string;
  readonly matchId: string;
  readonly matchCycleId: string;
  readonly inningsNumber: 1 | 2;
  readonly overNumber: number;
  readonly bucket: z.infer<typeof predictionBucketSchema>;
  readonly status: PredictionStatus;
  readonly actualRuns: number | null;
  readonly awardedPoints: 0 | 3 | 10 | null;
  readonly settledAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PredictionDistribution {
  readonly inningsNumber: 1 | 2;
  readonly overNumber: number;
  readonly total: number;
  readonly counts: Readonly<Record<z.infer<typeof predictionBucketSchema>, number>>;
  readonly percentages: Readonly<Record<z.infer<typeof predictionBucketSchema>, number>>;
}

export interface LeaderboardEntry {
  readonly rank: number;
  readonly userId: string;
  readonly displayName: string;
  readonly totalPoints: number;
  readonly settledPredictions: number;
  readonly exactPredictions: number;
  readonly adjacentPredictions: number;
  readonly accuracyPercentage: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
}

export interface LeaderboardResponse {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly cycleNumber: number;
  readonly leaderboard: LeaderboardEntry[];
  readonly updatedAt: string;
}

export interface PredictionStatsSummary {
  readonly totalPredictions: number;
  readonly settledPredictions: number;
  readonly exactPredictions: number;
  readonly adjacentPredictions: number;
  readonly totalPoints: number;
  readonly accuracyPercentage: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
}

export interface MyPredictionsResponse {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly cycleNumber: number;
  readonly activeOver: {
    readonly inningsNumber: 1 | 2;
    readonly overNumber: number;
    readonly locked: boolean;
    readonly eligibleOverNumber: number | null;
  } | null;
  readonly activePrediction: PredictionRecord | null;
  readonly lockedDistribution: PredictionDistribution | null;
  readonly stats: PredictionStatsSummary;
  readonly history: PredictionRecord[];
}

export interface CreatePredictionResponse {
  readonly prediction: PredictionRecord;
}

/**
 * Pure helper to compute current and best "correct prediction" streaks.
 * Ordered oldest -> newest. An exact match (10 points) counts as correct;
 * 3 (adjacent) or 0 resets the streak.
 */
export function calculatePredictionStreaks(awardedPointsChronological: readonly number[]): {
  currentStreak: number;
  bestStreak: number;
} {
  let currentStreak = 0;
  let bestStreak = 0;

  for (const pts of awardedPointsChronological) {
    if (pts === 10) {
      currentStreak += 1;
      if (currentStreak > bestStreak) bestStreak = currentStreak;
    } else {
      currentStreak = 0;
    }
  }

  return { currentStreak, bestStreak };
}

/**
 * Computes community distribution percentages safely without division by zero.
 * Intended to be returned ONLY after an over is locked or settled.
 */
export function buildPredictionDistribution(
  inningsNumber: 1 | 2,
  overNumber: number,
  counts: Readonly<Record<'0-5' | '6-10' | '11+', number>>,
): PredictionDistribution {
  const total = counts['0-5'] + counts['6-10'] + counts['11+'];
  const pct = (value: number): number =>
    total > 0 ? Number(((value * 100) / total).toFixed(1)) : 0;
  return {
    inningsNumber,
    overNumber,
    total,
    counts: {
      '0-5': counts['0-5'],
      '6-10': counts['6-10'],
      '11+': counts['11+'],
    },
    percentages: {
      '0-5': pct(counts['0-5']),
      '6-10': pct(counts['6-10']),
      '11+': pct(counts['11+']),
    },
  };
}
