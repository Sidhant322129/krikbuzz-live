import { describe, expect, it } from 'vitest';
import { buildCatchUpFromBalls, type CatchUpBallRecord } from '../services/ai/summary.service.js';

describe('buildCatchUpFromBalls', () => {
  it('returns zero-missed summary when no deliveries fall inside (fromSeq, toSeq]', () => {
    const res = buildCatchUpFromBalls({
      matchId: 'demo',
      currentCycleId: 'c2',
      fromSeq: 100,
      toSeq: 100,
      balls: [],
      settlements: [],
    });

    expect(res.ballsMissed).toBe(0);
    expect(res.runsScored).toBe(0);
    expect(res.wicketsFallen).toBe(0);
    expect(res.boundaries).toBe(0);
    expect(res.sixes).toBe(0);
    expect(res.segments).toEqual([]);
    expect(res.missedDeliverySeqs).toEqual([]);
    expect(res.summaryText).toBe('You are completely caught up.');
  });

  it('respects fixed upper bound and splits accurately across innings and demo cycle rollovers', () => {
    const balls: CatchUpBallRecord[] = [
      // Before outage (must be excluded)
      {
        seq: 100,
        cycleId: 'c1',
        cycleNumber: 1,
        inningsNumber: 1,
        overNumber: 19,
        totalRuns: 6,
        batterRuns: 6,
        boundaryType: 'six',
        isWicket: false,
      },
      // Missed in Cycle 1, Innings 1
      {
        seq: 101,
        cycleId: 'c1',
        cycleNumber: 1,
        inningsNumber: 1,
        overNumber: 19,
        totalRuns: 4,
        batterRuns: 4,
        boundaryType: 'four',
        isWicket: false,
      },
      {
        seq: 102,
        cycleId: 'c1',
        cycleNumber: 1,
        inningsNumber: 1,
        overNumber: 19,
        totalRuns: 0,
        batterRuns: 0,
        boundaryType: 'none',
        isWicket: true,
      },
      // Missed in Cycle 1, Innings 2
      {
        seq: 103,
        cycleId: 'c1',
        cycleNumber: 1,
        inningsNumber: 2,
        overNumber: 0,
        totalRuns: 7, // e.g. no-ball + six
        batterRuns: 6,
        boundaryType: 'six',
        isWicket: false,
      },
      // Missed after rollover into Cycle 2, Innings 1
      {
        seq: 104,
        cycleId: 'c2',
        cycleNumber: 2,
        inningsNumber: 1,
        overNumber: 0,
        totalRuns: 1,
        batterRuns: 0,
        boundaryType: 'none',
        isWicket: false,
      },
      // After fixed reconnect high-water mark (must be excluded!)
      {
        seq: 105,
        cycleId: 'c2',
        cycleNumber: 2,
        inningsNumber: 1,
        overNumber: 0,
        totalRuns: 6,
        batterRuns: 6,
        boundaryType: 'six',
        isWicket: false,
      },
    ];

    const res = buildCatchUpFromBalls({
      matchId: 'demo',
      currentCycleId: 'c2',
      fromSeq: 100,
      toSeq: 104,
      balls,
      settlements: [
        {
          predictionId: 'p1',
          cycleId: 'c1',
          inningsNumber: 1,
          overNumber: 19,
          bucket: '6-10',
          actualRuns: 10,
          awardedPoints: 10,
          settledAt: '2026-12-23T04:00:00.000Z',
        },
      ],
    });

    expect(res.ballsMissed).toBe(4);
    expect(res.runsScored).toBe(12); // 4 + 0 + 7 + 1 (excludes seq 100 & 105)
    expect(res.wicketsFallen).toBe(1);
    expect(res.fours).toBe(1);
    expect(res.sixes).toBe(1);
    expect(res.boundaries).toBe(2);
    expect(res.missedDeliverySeqs).toEqual([101, 102, 103, 104]);
    expect(res.settlements).toHaveLength(1);
    expect(res.segments).toEqual([
      {
        cycleId: 'c1',
        cycleNumber: 1,
        inningsNumber: 1,
        fromSeq: 101,
        toSeq: 102,
        ballsMissed: 2,
        runsScored: 4,
        wicketsFallen: 1,
        fours: 1,
        sixes: 0,
      },
      {
        cycleId: 'c1',
        cycleNumber: 1,
        inningsNumber: 2,
        fromSeq: 103,
        toSeq: 103,
        ballsMissed: 1,
        runsScored: 7,
        wicketsFallen: 0,
        fours: 0,
        sixes: 1,
      },
      {
        cycleId: 'c2',
        cycleNumber: 2,
        inningsNumber: 1,
        fromSeq: 104,
        toSeq: 104,
        ballsMissed: 1,
        runsScored: 1,
        wicketsFallen: 0,
        fours: 0,
        sixes: 0,
      },
    ]);
  });
});
