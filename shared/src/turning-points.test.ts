import { describe, expect, it } from 'vitest';
import {
  buildScorecardInnings,
  computeTurningPoints,
  type ScorecardBallInput,
} from './scorecard.js';

function ball(
  seq: number,
  overNumber: number,
  deliveryIndex: number,
  batterRuns: number,
  isWicket = false,
): ScorecardBallInput {
  return {
    seq,
    overNumber,
    deliveryIndex,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'b1',
    batterRuns,
    extraRuns: 0,
    extraType: 'none',
    secondaryExtraType: 'none',
    secondaryExtraRuns: 0,
    totalRuns: batterRuns,
    isWicket,
    wicketType: isWicket ? 'bowled' : null,
    dismissedPlayerId: isWicket ? 'p1' : null,
    isLegalDelivery: true,
  };
}

describe('computeTurningPoints (factual Match Time Machine highlights)', () => {
  it('identifies highest completed over, wicket cluster, boundary drought, and key partnership', () => {
    const balls: ScorecardBallInput[] = [
      // Over 1 (overNumber 0): 18 runs -> highest over
      ball(1, 0, 1, 4),
      ball(2, 0, 2, 6),
      ball(3, 0, 3, 2),
      ball(4, 0, 4, 4),
      ball(5, 0, 5, 1),
      ball(6, 0, 6, 1),
      // Over 2 (overNumber 1): 2 wickets, no boundaries
      ball(7, 1, 1, 0, true),
      ball(8, 1, 2, 1),
      ball(9, 1, 3, 0),
      ball(10, 1, 4, 0, true),
      ball(11, 1, 5, 1),
      ball(12, 1, 6, 1),
      // Over 3 (overNumber 2): drought extends past 12 legal balls
      ball(13, 2, 1, 1),
      ball(14, 2, 2, 0),
      ball(15, 2, 3, 1),
      ball(16, 2, 4, 1),
      ball(17, 2, 5, 0),
      ball(18, 2, 6, 1),
      // Over 4 (overNumber 3): still no boundaries
      ball(19, 3, 1, 1),
      ball(20, 3, 2, 1),
      ball(21, 3, 3, 0),
      ball(22, 3, 4, 1),
      ball(23, 3, 5, 1),
      ball(24, 3, 6, 1),
    ];

    const inn = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: { id: 't1', shortCode: 'ALP', name: 'Alpha', primaryColor: '#00875A' },
      bowlingTeam: { id: 't2', shortCode: 'BET', name: 'Beta', primaryColor: '#171918' },
      battingSquad: [
        { playerId: 'p1', name: 'A Batter', role: 'batter', jerseyNumber: 1 },
        { playerId: 'p2', name: 'B Batter', role: 'batter', jerseyNumber: 2 },
      ],
      bowlingSquad: [{ playerId: 'b1', name: 'C Bowler', role: 'bowler', jerseyNumber: 9 }],
      persistedTotalRuns: 0,
      persistedWickets: 0,
      persistedLegalBalls: 0,
      targetRuns: null,
      balls,
      ballsPerOver: 6,
    });

    const points = computeTurningPoints([inn], new Map([[1, balls]]));
    const kinds = points.map((p) => p.kind);

    expect(kinds).toContain('highest_over');
    expect(kinds).toContain('wicket_cluster');
    expect(kinds).toContain('boundary_drought');

    const high = points.find((p) => p.kind === 'highest_over')!;
    expect(high.overLabel).toBe('Over 1');
    expect(high.primarySeq).toBe(6);

    const cluster = points.find((p) => p.kind === 'wicket_cluster')!;
    expect(cluster.seqs).toEqual([7, 10]);

    const drought = points.find((p) => p.kind === 'boundary_drought')!;
    expect(drought.ruleExplanation).toContain('12+ consecutive legal balls');
  });
});
