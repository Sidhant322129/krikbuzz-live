import { describe, expect, it } from 'vitest';
import {
  buildScorecardInnings,
  computeScorecardResult,
  type ScorecardBallInput,
  type ScorecardPlayerRef,
  type ScorecardTeamInfo,
} from './scorecard.js';

const teamA: ScorecardTeamInfo = {
  id: 'team-a',
  shortCode: 'MUM',
  name: 'Mumbai Strikers',
  primaryColor: '#10b981',
};

const teamB: ScorecardTeamInfo = {
  id: 'team-b',
  shortCode: 'DEL',
  name: 'Delhi Capitals XI',
  primaryColor: '#3b82f6',
};

const squadA: ScorecardPlayerRef[] = [
  { playerId: 'a1', name: 'A. Sharma', role: 'batter', jerseyNumber: 1 },
  { playerId: 'a2', name: 'R. Verma', role: 'batter', jerseyNumber: 2 },
  { playerId: 'a3', name: 'K. Patel', role: 'all_rounder', jerseyNumber: 3 },
  { playerId: 'a4', name: 'S. Iyer', role: 'wicket_keeper', jerseyNumber: 4 },
];

const squadB: ScorecardPlayerRef[] = [
  { playerId: 'b1', name: 'J. Bumrah', role: 'bowler', jerseyNumber: 93 },
  { playerId: 'b2', name: 'M. Siraj', role: 'bowler', jerseyNumber: 73 },
];

describe('buildScorecardInnings', () => {
  it('reconciles batter runs, combined no-ball + bye/leg-bye extras, run-outs, and maidens', () => {
    const balls: ScorecardBallInput[] = [
      // Over 0 (bowler b1): 1 maiden over with a leg-bye!
      {
        seq: 1,
        overNumber: 0,
        deliveryIndex: 1,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      {
        seq: 2,
        overNumber: 0,
        deliveryIndex: 2,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'leg_bye',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 1,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      {
        seq: 3,
        overNumber: 0,
        deliveryIndex: 3,
        strikerId: 'a2',
        nonStrikerId: 'a1',
        bowlerId: 'b1',
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      {
        seq: 4,
        overNumber: 0,
        deliveryIndex: 4,
        strikerId: 'a2',
        nonStrikerId: 'a1',
        bowlerId: 'b1',
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      {
        seq: 5,
        overNumber: 0,
        deliveryIndex: 5,
        strikerId: 'a2',
        nonStrikerId: 'a1',
        bowlerId: 'b1',
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      {
        seq: 6,
        overNumber: 0,
        deliveryIndex: 6,
        strikerId: 'a2',
        nonStrikerId: 'a1',
        bowlerId: 'b1',
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      // Over 1 (bowler b2): no-ball + 2 byes, wide, four, non-striker run-out
      {
        seq: 7,
        overNumber: 1,
        deliveryIndex: 1,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        batterRuns: 0,
        extraRuns: 3,
        extraType: 'no_ball',
        secondaryExtraType: 'bye',
        secondaryExtraRuns: 2,
        totalRuns: 3,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: false,
      },
      {
        seq: 8,
        overNumber: 1,
        deliveryIndex: 2,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'wide',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 1,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: false,
      },
      {
        seq: 9,
        overNumber: 1,
        deliveryIndex: 3,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        batterRuns: 4,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 4,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        isLegalDelivery: true,
      },
      {
        seq: 10,
        overNumber: 1,
        deliveryIndex: 4,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        secondaryExtraType: 'none',
        secondaryExtraRuns: 0,
        totalRuns: 0,
        isWicket: true,
        wicketType: 'run_out',
        dismissedPlayerId: 'a2', // non-striker run-out!
        isLegalDelivery: true,
      },
    ];

    const sc = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB,
      persistedTotalRuns: 9,
      persistedWickets: 1,
      persistedLegalBalls: 8,
      targetRuns: null,
      balls,
    });

    // Total reconciliation: 4 batter runs + (1 lb + 1 nb + 2 b + 1 wd = 5 extras) = 9
    expect(sc.totalRuns).toBe(9);
    expect(sc.extras).toEqual({
      total: 5,
      wides: 1,
      noBalls: 1,
      byes: 2,
      legByes: 1,
    });
    expect(sc.reconciliation).toEqual({
      batterRuns: 4,
      extrasTotal: 5,
      computedTotal: 9,
      matchesTotal: true,
    });

    // Batter checks (wides excluded from ballsFaced, non-striker a2 marked run out)
    const a1 = sc.batting.find((b) => b.playerId === 'a1')!;
    const a2 = sc.batting.find((b) => b.playerId === 'a2')!;
    expect(a1.runs).toBe(4);
    expect(a1.fours).toBe(1);
    expect(a1.ballsFaced).toBe(5); // seq 1, 2, 7, 9, 10 (wide seq 8 excluded)
    expect(a1.status).toBe('batting');
    expect(a2.status).toBe('out');
    expect(a2.dismissalText).toBe('run out');

    // Yet to bat
    expect(sc.yetToBat.map((p) => p.playerId)).toEqual(['a3', 'a4']);

    // Bowler checks:
    // b1 bowled 1 maiden (leg-bye not charged to bowler)
    // b2 conceded 1 (nb) + 1 (wd) + 4 = 6 runs (2 byes off nb NOT charged), 0 wickets (run-out excluded)
    const b1 = sc.bowling.find((b) => b.playerId === 'b1')!;
    const b2 = sc.bowling.find((b) => b.playerId === 'b2')!;
    expect(b1).toMatchObject({ overs: '1.0', maidens: 1, runsConceded: 0, wickets: 0 });
    expect(b2).toMatchObject({
      overs: '0.2',
      maidens: 0,
      runsConceded: 6,
      wickets: 0,
      wides: 1,
      noBalls: 1,
    });

    // Fall of wicket & partnership
    expect(sc.fallOfWickets).toEqual([
      {
        wicketNumber: 1,
        score: 9,
        overs: '1.2',
        playerId: 'a2',
        playerName: 'R. Verma',
        dismissalType: 'run_out',
        seq: 10,
      },
    ]);
    expect(sc.partnerships).toHaveLength(1);
    expect(sc.partnerships[0]).toMatchObject({
      wicketNumber: 1,
      runs: 9,
      balls: 8,
      isCurrent: false,
    });

    // Over-by-over cumulative analytics summaries (incl. boundaries, extras, rolling momentum)
    expect(sc.overSummaries).toEqual([
      {
        overNumber: 0,
        runs: 1,
        cumulativeRuns: 1,
        wickets: 0,
        cumulativeWickets: 0,
        legalBalls: 6,
        runRate: 1,
        boundaries: 0,
        extras: 1,
        momentumRuns: 1,
      },
      {
        overNumber: 1,
        runs: 8,
        cumulativeRuns: 9,
        wickets: 1,
        cumulativeWickets: 1,
        legalBalls: 2,
        runRate: 6.75,
        boundaries: 1,
        extras: 4,
        momentumRuns: 9,
      },
    ]);
  });

  it('computes won by runs, won by wickets, and tie results accurately', () => {
    const mkInnings = (
      inningsNumber: 1 | 2,
      battingTeam: ScorecardTeamInfo,
      bowlingTeam: ScorecardTeamInfo,
      totalRuns: number,
      wickets: number,
      legalBalls: number,
    ) =>
      buildScorecardInnings({
        inningsNumber,
        status: 'completed',
        battingTeam,
        bowlingTeam,
        battingSquad: [],
        bowlingSquad: [],
        persistedTotalRuns: totalRuns,
        persistedWickets: wickets,
        persistedLegalBalls: legalBalls,
        targetRuns: inningsNumber === 2 ? 151 : null,
        balls: [],
      });

    const inn1 = mkInnings(1, teamA, teamB, 150, 6, 120);

    const chaseWin = computeScorecardResult(inn1, mkInnings(2, teamB, teamA, 151, 3, 110), 20);
    expect(chaseWin).toMatchObject({
      type: 'wickets',
      winnerShortCode: 'DEL',
      margin: 7,
      remainingBalls: 10,
    });

    const defendWin = computeScorecardResult(inn1, mkInnings(2, teamB, teamA, 138, 10, 114), 20);
    expect(defendWin).toMatchObject({
      type: 'runs',
      winnerShortCode: 'MUM',
      margin: 12,
      remainingBalls: 6,
    });

    const tie = computeScorecardResult(inn1, mkInnings(2, teamB, teamA, 150, 8, 120), 20);
    expect(tie).toMatchObject({
      type: 'tie',
      winnerTeamId: null,
      summary: 'Match tied',
    });
  });
});
