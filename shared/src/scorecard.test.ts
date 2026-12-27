import { describe, expect, it } from 'vitest';
import {
  buildScorecardInnings,
  computeScorecardResult,
  evaluateChaseOutcome,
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

  it('tracks strike rotation, end-of-over rotation, returning bowlers, partnership reset, and 0-ball incoming batters', () => {
    const mkBall = (
      overrides: Partial<ScorecardBallInput> &
        Pick<
          ScorecardBallInput,
          'seq' | 'overNumber' | 'deliveryIndex' | 'strikerId' | 'nonStrikerId' | 'bowlerId'
        >,
    ): ScorecardBallInput => ({
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'none',
      secondaryExtraType: 'none',
      secondaryExtraRuns: 0,
      totalRuns: overrides.batterRuns ?? 0,
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      isLegalDelivery: true,
      ...overrides,
    });

    // 1. Odd-run strike rotation (1 run -> striker swaps from a1 to a2).
    const afterSingle = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB,
      persistedTotalRuns: 1,
      persistedWickets: 0,
      persistedLegalBalls: 1,
      targetRuns: null,
      balls: [
        mkBall({
          seq: 1,
          overNumber: 0,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          batterRuns: 1,
        }),
      ],
    });
    expect(afterSingle.strikerId).toBe('a2');
    expect(afterSingle.nonStrikerId).toBe('a1');
    expect(afterSingle.currentBowlerId).toBe('b1');

    // 2. End-of-over rotation + returning bowler (never guesses next bowler after ball 6).
    const over0 = [1, 2, 3, 4, 5, 6].map((d) =>
      mkBall({
        seq: d,
        overNumber: 0,
        deliveryIndex: d,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batterRuns: d === 6 ? 1 : 0, // odd run + end-of-over double swap -> a1 keeps strike!
      }),
    );
    const endOver0 = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB,
      persistedTotalRuns: 1,
      persistedWickets: 0,
      persistedLegalBalls: 6,
      targetRuns: null,
      balls: over0,
    });
    expect(endOver0.strikerId).toBe('a1');
    expect(endOver0.nonStrikerId).toBe('a2');
    expect(endOver0.currentBowlerId).toBeNull();

    // Returning bowler b1 in over 2 while b2 bowled over 1 (bowling array order stays [b1, b2]).
    const over1 = [1, 2, 3, 4, 5, 6].map((d) =>
      mkBall({
        seq: 6 + d,
        overNumber: 1,
        deliveryIndex: d,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        batterRuns: 0,
      }),
    );
    const returningBall = mkBall({
      seq: 13,
      overNumber: 2,
      deliveryIndex: 1,
      strikerId: 'a2',
      nonStrikerId: 'a1',
      bowlerId: 'b1',
      batterRuns: 4,
      boundaryType: 'four',
    });
    const returningState = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB,
      persistedTotalRuns: 5,
      persistedWickets: 0,
      persistedLegalBalls: 13,
      targetRuns: null,
      balls: [...over0, ...over1, returningBall],
    });
    expect(returningState.bowling.map((b) => b.playerId)).toEqual(['b1', 'b2']);
    expect(returningState.currentBowlerId).toBe('b1');

    // 3. Partnership reset after wicket + new batter with 0 balls when authoritative IDs supplied.
    const wicketBall = mkBall({
      seq: 14,
      overNumber: 2,
      deliveryIndex: 2,
      strikerId: 'a2',
      nonStrikerId: 'a1',
      bowlerId: 'b1',
      batterRuns: 0,
      isWicket: true,
      wicketType: 'bowled',
      dismissedPlayerId: 'a2',
    });
    const afterWicketAuth = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB,
      persistedTotalRuns: 5,
      persistedWickets: 1,
      persistedLegalBalls: 14,
      targetRuns: null,
      balls: [...over0, ...over1, returningBall, wicketBall],
      strikerId: 'a3',
      nonStrikerId: 'a1',
      currentBowlerId: 'b1',
    });
    const incoming = afterWicketAuth.batting.find((b) => b.playerId === 'a3')!;
    expect(incoming).toMatchObject({ runs: 0, ballsFaced: 0, strikeRate: 0, status: 'batting' });
    expect(afterWicketAuth.partnerships).toHaveLength(2);
    expect(afterWicketAuth.partnerships[0]).toMatchObject({ runs: 5, balls: 14, isCurrent: false });
    expect(afterWicketAuth.partnerships[1]).toMatchObject({
      batter1Id: 'a3',
      batter2Id: 'a1',
      runs: 0,
      balls: 0,
      isCurrent: true,
    });

    // 4. Authoritative between-overs null bowler overrides lastBall bowler.
    const authNullBowler = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB,
      persistedTotalRuns: 5,
      persistedWickets: 0,
      persistedLegalBalls: 13,
      targetRuns: null,
      balls: [...over0, ...over1, returningBall],
      strikerId: 'a1',
      nonStrikerId: 'a2',
      currentBowlerId: null,
    });
    expect(authNullBowler.currentBowlerId).toBeNull();
    expect(authNullBowler.strikerId).toBe('a1');
  });

  it('handles wides, no-balls, non-striker run-out crossing, final-ball wicket, multi-over returning bowler, and completed innings', () => {
    const mkBall = (
      overrides: Partial<ScorecardBallInput> &
        Pick<
          ScorecardBallInput,
          'seq' | 'overNumber' | 'deliveryIndex' | 'strikerId' | 'nonStrikerId' | 'bowlerId'
        >,
    ): ScorecardBallInput => ({
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'none',
      secondaryExtraType: 'none',
      secondaryExtraRuns: 0,
      totalRuns: (overrides.batterRuns ?? 0) + (overrides.extraRuns ?? 0),
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      isLegalDelivery: overrides.extraType !== 'wide' && overrides.extraType !== 'no_ball',
      ...overrides,
    });

    const squadB3: ScorecardPlayerRef[] = [
      ...squadB,
      { playerId: 'b3', name: 'R. Ashwin', role: 'bowler', jerseyNumber: 99 },
    ];

    // Wide (1 run -> no swap) vs Wide+1 (2 runs -> 1 physical crossing -> swap).
    const afterWide1 = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 1,
      persistedWickets: 0,
      persistedLegalBalls: 0,
      targetRuns: null,
      balls: [
        mkBall({
          seq: 1,
          overNumber: 0,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          extraType: 'wide',
          extraRuns: 1,
        }),
      ],
    });
    expect(afterWide1.strikerId).toBe('a1');
    expect(afterWide1.nonStrikerId).toBe('a2');
    expect(afterWide1.currentBowlerId).toBe('b1');
    expect(afterWide1.batting.find((b) => b.playerId === 'a1')!.ballsFaced).toBe(0);

    const afterWide2 = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 2,
      persistedWickets: 0,
      persistedLegalBalls: 0,
      targetRuns: null,
      balls: [
        mkBall({
          seq: 1,
          overNumber: 0,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          extraType: 'wide',
          extraRuns: 2,
        }),
      ],
    });
    expect(afterWide2.strikerId).toBe('a2');
    expect(afterWide2.nonStrikerId).toBe('a1');

    // No-ball + 1 batter run (swaps strike, increments ballsFaced, charges bowler 2).
    const afterNbSingle = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 2,
      persistedWickets: 0,
      persistedLegalBalls: 0,
      targetRuns: null,
      balls: [
        mkBall({
          seq: 1,
          overNumber: 0,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          extraType: 'no_ball',
          extraRuns: 1,
          batterRuns: 1,
        }),
      ],
    });
    expect(afterNbSingle.strikerId).toBe('a2');
    expect(afterNbSingle.nonStrikerId).toBe('a1');
    expect(afterNbSingle.batting.find((b) => b.playerId === 'a1')!.ballsFaced).toBe(1);
    expect(afterNbSingle.bowling.find((b) => b.playerId === 'b1')!.runsConceded).toBe(2);

    // No-ball + 1 bye (swaps strike, does NOT charge bye to bowler).
    const afterNbBye = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 2,
      persistedWickets: 0,
      persistedLegalBalls: 0,
      targetRuns: null,
      balls: [
        mkBall({
          seq: 1,
          overNumber: 0,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          extraType: 'no_ball',
          extraRuns: 2,
          secondaryExtraType: 'bye',
          secondaryExtraRuns: 1,
        }),
      ],
    });
    expect(afterNbBye.strikerId).toBe('a2');
    expect(afterNbBye.nonStrikerId).toBe('a1');
    expect(afterNbBye.bowling.find((b) => b.playerId === 'b1')!.runsConceded).toBe(1);

    // Non-striker run-out with battersCrossed=true & explicit nextBatterId='a3'.
    const nonStrikerRunOut = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 0,
      persistedWickets: 1,
      persistedLegalBalls: 1,
      targetRuns: null,
      balls: [
        mkBall({
          seq: 1,
          overNumber: 0,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          isWicket: true,
          wicketType: 'run_out',
          dismissedPlayerId: 'a2',
          battersCrossed: true,
          nextBatterId: 'a3',
        }),
      ],
    });
    expect(nonStrikerRunOut.strikerId).toBe('a3');
    expect(nonStrikerRunOut.nonStrikerId).toBe('a1');
    expect(nonStrikerRunOut.bowling.find((b) => b.playerId === 'b1')!.wickets).toBe(0);
    expect(nonStrikerRunOut.partnerships[1]).toMatchObject({
      batter1Id: 'a3',
      batter2Id: 'a1',
      runs: 0,
      balls: 0,
      isCurrent: true,
    });

    // Wicket on final ball of over (0.6) with incoming batter a3:
    // striker a1 out -> a3 replaces striker -> end-of-over swap puts surviving a2 on strike; bowler null!
    const overWithLastBallWicket = [1, 2, 3, 4, 5, 6].map((d) =>
      mkBall({
        seq: d,
        overNumber: 0,
        deliveryIndex: d,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        ...(d === 6
          ? {
              isWicket: true,
              wicketType: 'caught' as const,
              dismissedPlayerId: 'a1',
              nextBatterId: 'a3',
            }
          : {}),
      }),
    );
    const afterFinalBallWkt = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 0,
      persistedWickets: 1,
      persistedLegalBalls: 6,
      targetRuns: null,
      balls: overWithLastBallWicket,
    });
    expect(afterFinalBallWkt.strikerId).toBe('a2');
    expect(afterFinalBallWkt.nonStrikerId).toBe('a3');
    expect(afterFinalBallWkt.currentBowlerId).toBeNull();
    expect(afterFinalBallWkt.batting.find((b) => b.playerId === 'a3')).toMatchObject({
      runs: 0,
      ballsFaced: 0,
      status: 'batting',
    });

    // Returning bowler after multiple overs (b1 -> b2 -> b3 -> b1 keeps order [b1, b2, b3]).
    const mkOver = (overNum: number, startSeq: number, bowlerId: string) =>
      [1, 2, 3, 4, 5, 6].map((d) =>
        mkBall({
          seq: startSeq + d - 1,
          overNumber: overNum,
          deliveryIndex: d,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId,
        }),
      );
    const multiOverReturning = buildScorecardInnings({
      inningsNumber: 1,
      status: 'live',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 0,
      persistedWickets: 0,
      persistedLegalBalls: 19,
      targetRuns: null,
      balls: [
        ...mkOver(0, 1, 'b1'),
        ...mkOver(1, 7, 'b2'),
        ...mkOver(2, 13, 'b3'),
        mkBall({
          seq: 19,
          overNumber: 3,
          deliveryIndex: 1,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
        }),
      ],
    });
    expect(multiOverReturning.bowling.map((b) => b.playerId)).toEqual(['b1', 'b2', 'b3']);
    expect(multiOverReturning.currentBowlerId).toBe('b1');

    // Completed innings clears crease pointers and marks no partnership current.
    const completed = buildScorecardInnings({
      inningsNumber: 1,
      status: 'completed',
      battingTeam: teamA,
      bowlingTeam: teamB,
      battingSquad: squadA,
      bowlingSquad: squadB3,
      persistedTotalRuns: 0,
      persistedWickets: 0,
      persistedLegalBalls: 19,
      targetRuns: null,
      balls: multiOverReturning.bowling.length ? [...mkOver(0, 1, 'b1')] : [],
      strikerId: 'a1',
      nonStrikerId: 'a2',
      currentBowlerId: 'b1',
    });
    expect(completed.strikerId).toBeNull();
    expect(completed.nonStrikerId).toBeNull();
    expect(completed.currentBowlerId).toBeNull();
    expect(completed.partnerships.every((p) => !p.isCurrent)).toBe(true);
  });

  it('evaluates tied, all-out loss, overs-exhausted loss, won, ongoing, and null-target chases identically to engine semantics', () => {
    expect(
      evaluateChaseOutcome({
        targetRuns: 200,
        currentRuns: 199,
        wickets: 9,
        legalBalls: 120,
        oversPerInnings: 20,
        battingTeamLabel: 'BLR',
        bowlingTeamLabel: 'MUM',
      }),
    ).toMatchObject({ status: 'tied', runMargin: 0, remainingBalls: 0, summary: 'Match tied' });

    expect(
      evaluateChaseOutcome({
        targetRuns: 200,
        currentRuns: 193,
        wickets: 10,
        legalBalls: 110,
        oversPerInnings: 20,
        battingTeamLabel: 'BLR',
        bowlingTeamLabel: 'MUM',
      }),
    ).toMatchObject({
      status: 'lost',
      runMargin: 6,
      runsNeeded: 7,
      remainingBalls: 10,
      summary: 'MUM won by 6 runs',
    });

    expect(
      evaluateChaseOutcome({
        targetRuns: 200,
        currentRuns: 199,
        wickets: 10,
        legalBalls: 115,
        oversPerInnings: 20,
      }),
    ).toMatchObject({ status: 'tied', summary: 'Match tied' });

    expect(
      evaluateChaseOutcome({
        targetRuns: 200,
        currentRuns: 198,
        wickets: 9,
        legalBalls: 120,
        oversPerInnings: 20,
        bowlingTeamLabel: 'MUM',
      }),
    ).toMatchObject({ status: 'lost', runMargin: 1, summary: 'MUM won by 1 run' });

    expect(
      evaluateChaseOutcome({
        targetRuns: 200,
        currentRuns: 200,
        wickets: 4,
        legalBalls: 113,
        oversPerInnings: 20,
        battingTeamLabel: 'BLR',
      }),
    ).toMatchObject({
      status: 'won',
      wicketsRemaining: 6,
      remainingBalls: 7,
      summary: 'BLR won by 6 wickets (7 balls left)',
    });

    expect(
      evaluateChaseOutcome({
        targetRuns: 200,
        currentRuns: 150,
        wickets: 4,
        legalBalls: 96,
        oversPerInnings: 20,
      }),
    ).toMatchObject({ status: 'ongoing', runsNeeded: 50, remainingBalls: 24, summary: null });

    expect(
      evaluateChaseOutcome({
        targetRuns: null,
        currentRuns: 80,
        wickets: 2,
        legalBalls: 60,
        oversPerInnings: 20,
      }),
    ).toMatchObject({ status: 'not_applicable', summary: null });
  });
});
