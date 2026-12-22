import { describe, expect, it } from 'vitest';
import {
  buildPredictionDistribution,
  calculatePredictionPoints,
  calculatePredictionStreaks,
  createPredictionRequestSchema,
  getRunsBucket,
  type PredictionBucket,
} from './index.js';

describe('shared prediction contracts & scoring', () => {
  it('scores all 9 bucket combinations accurately (10 exact, 3 adjacent, 0 miss)', () => {
    const matrix: Array<[PredictionBucket, PredictionBucket, 0 | 3 | 10]> = [
      ['0-5', '0-5', 10],
      ['0-5', '6-10', 3],
      ['0-5', '11+', 0],
      ['6-10', '0-5', 3],
      ['6-10', '6-10', 10],
      ['6-10', '11+', 3],
      ['11+', '0-5', 0],
      ['11+', '6-10', 3],
      ['11+', '11+', 10],
    ];
    for (const [predicted, actual, expected] of matrix) {
      expect(calculatePredictionPoints(predicted, actual)).toBe(expected);
    }
  });

  it('maps boundary totals 5, 6, 10, 11 to the right buckets', () => {
    expect(getRunsBucket(0)).toBe('0-5');
    expect(getRunsBucket(5)).toBe('0-5');
    expect(getRunsBucket(6)).toBe('6-10');
    expect(getRunsBucket(10)).toBe('6-10');
    expect(getRunsBucket(11)).toBe('11+');
  });

  it('calculates current and best exact-prediction streaks', () => {
    expect(calculatePredictionStreaks([])).toEqual({ currentStreak: 0, bestStreak: 0 });
    expect(calculatePredictionStreaks([10, 10, 3, 10, 10, 10, 0, 10])).toEqual({
      currentStreak: 1,
      bestStreak: 3,
    });
    expect(calculatePredictionStreaks([10, 10])).toEqual({ currentStreak: 2, bestStreak: 2 });
  });

  it('builds safe community distribution percentages', () => {
    expect(buildPredictionDistribution(1, 2, { '0-5': 0, '6-10': 0, '11+': 0 })).toEqual({
      inningsNumber: 1,
      overNumber: 2,
      total: 0,
      counts: { '0-5': 0, '6-10': 0, '11+': 0 },
      percentages: { '0-5': 0, '6-10': 0, '11+': 0 },
    });

    const dist = buildPredictionDistribution(1, 2, { '0-5': 1, '6-10': 2, '11+': 1 });
    expect(dist.total).toBe(4);
    expect(dist.percentages).toEqual({ '0-5': 25, '6-10': 50, '11+': 25 });
  });

  it('validates prediction payloads strictly and rejects extra fields', () => {
    expect(
      createPredictionRequestSchema.safeParse({ innings: 1, over: 0, bucket: '6-10' }).success,
    ).toBe(true);
    expect(
      createPredictionRequestSchema.safeParse({ innings: 1, over: 0, bucket: '12+' }).success,
    ).toBe(false);
    expect(
      createPredictionRequestSchema.safeParse({
        innings: 1,
        over: 0,
        bucket: '0-5',
        awardedPoints: 10,
      }).success,
    ).toBe(false);
    expect(
      createPredictionRequestSchema.safeParse({ innings: 3, over: 0, bucket: '0-5' }).success,
    ).toBe(false);
    expect(
      createPredictionRequestSchema.safeParse({ innings: 1, over: -1, bucket: '0-5' }).success,
    ).toBe(false);
  });
});
