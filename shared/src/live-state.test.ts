import { describe, expect, it } from 'vitest';
import {
  reconcileLiveMatchState,
  shouldAcceptScorecardSnapshot,
  type ReconcilableSnapshot,
} from './live-state.js';
import type { BallWsMessage } from './realtime/types.js';
import type { ScorecardInnings } from './scorecard.js';

function makeInnings(overrides: Partial<ScorecardInnings>): ScorecardInnings {
  return {
    inningsNumber: 1,
    status: 'live',
    battingTeam: { id: 't1', shortCode: 'MUM', name: 'Mumbai Strikers', primaryColor: '#111' },
    bowlingTeam: { id: 't2', shortCode: 'DEL', name: 'Delhi Wolves', primaryColor: '#222' },
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    targetRuns: null,
    extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batting: [
      {
        playerId: 'b1',
        name: 'Aarav',
        role: 'batter',
        runs: 50,
        ballsFaced: 30,
        fours: 5,
        sixes: 2,
        strikeRate: 166.7,
        status: 'batting',
        dismissalText: 'batting',
      },
      {
        playerId: 'b2',
        name: 'Vihaan',
        role: 'batter',
        runs: 20,
        ballsFaced: 15,
        fours: 2,
        sixes: 0,
        strikeRate: 133.3,
        status: 'batting',
        dismissalText: 'batting',
      },
    ],
    yetToBat: Array.from({ length: 9 }, (_, i) => ({
      playerId: `p${i + 3}`,
      name: `Player ${i + 3}`,
      role: 'batter' as const,
      jerseyNumber: i + 3,
    })),
    bowling: [
      {
        playerId: 'bw1',
        name: 'Rohan',
        role: 'bowler',
        legalBalls: 24,
        overs: '4.0',
        maidens: 0,
        runsConceded: 32,
        wickets: 2,
        economy: 8,
        wides: 0,
        noBalls: 0,
      },
    ],
    fallOfWickets: [],
    partnerships: [
      {
        wicketNumber: 1,
        batter1Id: 'b1',
        batter1Name: 'Aarav',
        batter2Id: 'b2',
        batter2Name: 'Vihaan',
        runs: 70,
        balls: 45,
        isCurrent: true,
      },
    ],
    strikerId: 'b1',
    nonStrikerId: 'b2',
    currentBowlerId: 'bw1',
    reconciliation: { batterRuns: 70, extrasTotal: 0, computedTotal: 70, matchesTotal: true },
    ...overrides,
  };
}

function makeBall(overrides: Partial<BallWsMessage>): BallWsMessage {
  return {
    type: 'ball',
    matchId: 'demo',
    seq: 120,
    cycleId: 'cycle-1',
    inningsNumber: 1,
    overNumber: 19,
    deliveryIndex: 6,
    legalBallCount: 6,
    strikerId: 'b1',
    nonStrikerId: 'b2',
    bowlerId: 'bw1',
    batterRuns: 1,
    extraRuns: 0,
    extraType: 'none',
    totalRuns: 1,
    isLegalDelivery: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayerId: null,
    bowledAt: '2026-12-27T10:00:00.000Z',
    replayed: false,
    score: {
      inningsNumber: 1,
      totalRuns: 179,
      wickets: 8,
      legalBalls: 120,
      overs: '20.0',
      runRate: 8.95,
    },
    ...overrides,
  };
}

describe('reconcileLiveMatchState', () => {
  it('reproduces and fixes the exact 179/8 -> Need 1 off 120 innings transition bug', () => {
    // Backend transitioned to Innings 2 at identical lastSeq = 120
    const inn1Done = makeInnings({
      inningsNumber: 1,
      status: 'completed',
      totalRuns: 179,
      wickets: 8,
      legalBalls: 120,
      overs: '20.0',
      runRate: 8.95,
    });
    const inn2Fresh = makeInnings({
      inningsNumber: 2,
      status: 'live',
      battingTeam: { id: 't2', shortCode: 'DEL', name: 'Delhi Wolves', primaryColor: '#222' },
      bowlingTeam: { id: 't1', shortCode: 'MUM', name: 'Mumbai Strikers', primaryColor: '#111' },
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      targetRuns: 180,
      batting: [],
      bowling: [],
      partnerships: [],
      strikerId: null,
      nonStrikerId: null,
      currentBowlerId: null,
    });
    const snapshot: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      cycleNumber: 1,
      title: 'Mumbai Strikers vs Delhi Wolves',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 2,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      remainingLegalBalls: 120,
      targetRuns: 180,
      requiredRunRate: 9.0,
      lastSeq: 120,
      innings: [inn1Done, inn2Fresh],
      recentBalls: [],
    };
    // Stream still holds ball 120 of Innings 1 with the SAME cycleId and SAME seq = 120
    const streamLatestBall = makeBall({
      seq: 120,
      inningsNumber: 1,
      freeHitDelivery: true,
      score: {
        inningsNumber: 1,
        totalRuns: 179,
        wickets: 8,
        legalBalls: 120,
        overs: '20.0',
        runRate: 8.95,
      },
    });

    const state = reconcileLiveMatchState({
      snapshot,
      streamBalls: [streamLatestBall],
      streamLastSeq: 120,
      streamLatestBall,
    });

    expect(state.source).toBe('snapshot');
    expect(state.inningsNumber).toBe(2);
    expect(state.totalRuns).toBe(0);
    expect(state.wickets).toBe(0);
    expect(state.overs).toBe('0.0');
    expect(state.targetRuns).toBe(180);
    expect(state.runsNeeded).toBe(180);
    expect(state.remainingLegalBalls).toBe(120);
    expect(state.requiredRunRate).toBe(9);
    expect(state.chaseProgress).toBe(0);
    expect(state.isFreeHit).toBe(false);
    expect(state.currentBatters).toEqual([]);
    expect(state.currentBowler).toBeNull();
    expect(state.currentPartnership).toBeNull();
    expect(state.recentBalls).toEqual([]);
    expect(state.battingCode).toBe('DEL');
  });

  it('keeps remainingLegalBalls and requiredRunRate synchronized when stream leads in Innings 2 chase', () => {
    const snapshot: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'Mumbai vs Delhi',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 2,
      totalRuns: 100,
      wickets: 3,
      legalBalls: 60,
      overs: '10.0',
      runRate: 10,
      remainingLegalBalls: 60,
      targetRuns: 180,
      requiredRunRate: 8,
      lastSeq: 180,
      innings: [makeInnings({ inningsNumber: 2, totalRuns: 100, legalBalls: 60, targetRuns: 180 })],
      recentBalls: [],
    };
    const nextBall = makeBall({
      seq: 181,
      inningsNumber: 2,
      totalRuns: 4,
      batterRuns: 4,
      boundaryType: 'four',
      score: {
        inningsNumber: 2,
        totalRuns: 104,
        wickets: 3,
        legalBalls: 61,
        overs: '10.1',
        runRate: 10.23,
      },
    });
    const state = reconcileLiveMatchState({
      snapshot,
      streamBalls: [nextBall],
      streamLastSeq: 181,
      streamLatestBall: nextBall,
    });
    expect(state.source).toBe('stream');
    expect(state.totalRuns).toBe(104);
    expect(state.remainingLegalBalls).toBe(59);
    expect(state.runsNeeded).toBe(76);
    expect(state.requiredRunRate).toBe(Number(((76 * 6) / 59).toFixed(2)));
    expect(state.chaseProgress).toBe(58);
  });

  it('handles Innings 1 completion ball before REST refreshes (no target leak, clears active crease)', () => {
    const snapshot: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'Mumbai vs Delhi',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 1,
      totalRuns: 175,
      wickets: 8,
      legalBalls: 119,
      overs: '19.5',
      runRate: 8.82,
      remainingLegalBalls: 1,
      targetRuns: null,
      lastSeq: 119,
      innings: [makeInnings({ inningsNumber: 1, status: 'live', totalRuns: 175, legalBalls: 119 })],
      recentBalls: [],
    };
    const finalBall = makeBall({
      seq: 120,
      inningsNumber: 1,
      totalRuns: 4,
      batterRuns: 4,
      score: {
        inningsNumber: 1,
        totalRuns: 179,
        wickets: 8,
        legalBalls: 120,
        overs: '20.0',
        runRate: 8.95,
      },
    });
    const state = reconcileLiveMatchState({
      snapshot,
      streamBalls: [finalBall],
      streamLastSeq: 120,
      streamLatestBall: finalBall,
    });
    expect(state.inningsNumber).toBe(1);
    expect(state.totalRuns).toBe(179);
    expect(state.targetRuns).toBeNull();
    expect(state.runsNeeded).toBeNull();
    expect(state.isInningsCompleted).toBe(true);
    expect(state.currentBatters).toEqual([]);
    expect(state.currentBowler).toBeNull();
    expect(state.currentPartnership).toBeNull();
    expect(state.needsImmediateReconcile).toBe(true);
  });

  it('does not leak Innings 1 batters/bowler when stream receives ball 1 of Innings 2 before REST', () => {
    const snapshot: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'Mumbai vs Delhi',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 1,
      totalRuns: 179,
      wickets: 8,
      legalBalls: 120,
      overs: '20.0',
      runRate: 8.95,
      lastSeq: 120,
      innings: [
        makeInnings({
          inningsNumber: 1,
          status: 'live',
          totalRuns: 179,
          wickets: 8,
          legalBalls: 120,
        }),
      ],
      recentBalls: [
        { seq: 120, totalRuns: 1, extraType: 'none', isWicket: false, inningsNumber: 1 },
      ],
    };
    const inn2Ball1 = makeBall({
      seq: 121,
      inningsNumber: 2,
      overNumber: 0,
      legalBallCount: 1,
      totalRuns: 6,
      batterRuns: 6,
      boundaryType: 'six',
      score: {
        inningsNumber: 2,
        totalRuns: 6,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        runRate: 36,
      },
    });
    const state = reconcileLiveMatchState({
      snapshot,
      streamBalls: [inn2Ball1],
      streamLastSeq: 121,
      streamLatestBall: inn2Ball1,
    });
    expect(state.inningsNumber).toBe(2);
    expect(state.totalRuns).toBe(6);
    expect(state.targetRuns).toBe(180);
    expect(state.runsNeeded).toBe(174);
    expect(state.remainingLegalBalls).toBe(119);
    expect(state.currentBatters).toEqual([]);
    expect(state.currentBowler).toBeNull();
    expect(state.recentBalls.map((b) => b.seq)).toEqual([121]);
    expect(state.needsImmediateReconcile).toBe(true);
  });

  it('prevents delayed out-of-order REST snapshots from regressing seq, innings, status, or cycle', () => {
    const cur = {
      cycleId: 'cycle-2',
      cycleNumber: 2,
      lastSeq: 240,
      inningsNumber: 2,
      status: 'live',
    };
    // Older cycle arriving late
    expect(
      shouldAcceptScorecardSnapshot(cur, {
        cycleId: 'cycle-1',
        cycleNumber: 1,
        lastSeq: 239,
        inningsNumber: 2,
        status: 'completed',
      }),
    ).toBe(false);
    // Older innings at same seq arriving late
    expect(
      shouldAcceptScorecardSnapshot(cur, {
        cycleId: 'cycle-2',
        cycleNumber: 2,
        lastSeq: 240,
        inningsNumber: 1,
        status: 'live',
      }),
    ).toBe(false);
    // Completed status at same seq/innings accepted
    expect(
      shouldAcceptScorecardSnapshot(cur, {
        cycleId: 'cycle-2',
        cycleNumber: 2,
        lastSeq: 240,
        inningsNumber: 2,
        status: 'completed',
      }),
    ).toBe(true);
    // New cycle with higher seq accepted
    expect(
      shouldAcceptScorecardSnapshot(cur, {
        cycleId: 'cycle-3',
        cycleNumber: 3,
        lastSeq: 241,
        inningsNumber: 1,
        status: 'live',
      }),
    ).toBe(true);
    // Same cycle older seq rejected
    expect(
      shouldAcceptScorecardSnapshot(cur, {
        cycleId: 'cycle-2',
        cycleNumber: 2,
        lastSeq: 239,
        inningsNumber: 2,
        status: 'live',
      }),
    ).toBe(false);
  });

  it('handles cycle rollover on stream cleanly without mixing old cycle score or target', () => {
    const snapshot: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'Mumbai vs Delhi',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 2,
      totalRuns: 175,
      wickets: 5,
      legalBalls: 110,
      overs: '18.2',
      runRate: 9.55,
      targetRuns: 180,
      lastSeq: 230,
      innings: [makeInnings({ inningsNumber: 2, targetRuns: 180 })],
      recentBalls: [],
    };
    const nextCycleBall = makeBall({
      seq: 231,
      cycleId: 'cycle-2',
      inningsNumber: 1,
      score: {
        inningsNumber: 1,
        totalRuns: 4,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        runRate: 24,
      },
    });
    const state = reconcileLiveMatchState({
      snapshot,
      streamBalls: [nextCycleBall],
      streamLastSeq: 231,
      streamLatestBall: nextCycleBall,
    });
    expect(state.source).toBe('snapshot');
    expect(state.cycleId).toBe('cycle-1');
    expect(state.needsImmediateReconcile).toBe(true);
  });

  it('clears chase targets and required rate for tied, all-out, and won chases', () => {
    const tied: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'MUM vs DEL',
      status: 'completed',
      oversPerInnings: 20,
      inningsNumber: 2,
      totalRuns: 179,
      wickets: 7,
      legalBalls: 120,
      overs: '20.0',
      runRate: 8.95,
      targetRuns: 180,
      lastSeq: 240,
      result: {
        type: 'tie',
        winnerTeamId: null,
        winnerShortCode: null,
        margin: 0,
        remainingBalls: 0,
        summary: 'Match tied',
      },
      innings: [
        makeInnings({
          inningsNumber: 2,
          status: 'completed',
          totalRuns: 179,
          legalBalls: 120,
          targetRuns: 180,
        }),
      ],
      recentBalls: [],
    };
    const tiedState = reconcileLiveMatchState({
      snapshot: tied,
      streamBalls: [],
      streamLastSeq: 240,
      streamLatestBall: null,
    });
    expect(tiedState.isMatchCompleted).toBe(true);
    expect(tiedState.runsNeeded).toBeNull();
    expect(tiedState.requiredRunRate).toBeNull();
    expect(tiedState.currentBatters).toEqual([]);
    expect(tiedState.currentBowler).toBeNull();

    const won: ReconcilableSnapshot = {
      ...tied,
      totalRuns: 182,
      legalBalls: 112,
      result: {
        type: 'wickets',
        winnerTeamId: 't2',
        winnerShortCode: 'DEL',
        margin: 3,
        remainingBalls: 8,
        summary: 'DEL won by 3 wickets (8 balls left)',
      },
    };
    const wonState = reconcileLiveMatchState({
      snapshot: won,
      streamBalls: [],
      streamLastSeq: 232,
      streamLatestBall: null,
    });
    expect(wonState.chaseProgress).toBe(100);
    expect(wonState.runsNeeded).toBeNull();
    expect(wonState.requiredRunRate).toBeNull();
  });

  it('handles equal seq across cycle rollover, delayed WS behind snapshot, and snapshot ahead of WS', () => {
    const cycle1Snap: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      cycleNumber: 1,
      title: 'MUM vs DEL',
      status: 'completed',
      oversPerInnings: 20,
      inningsNumber: 2,
      totalRuns: 180,
      wickets: 5,
      legalBalls: 115,
      overs: '19.1',
      runRate: 9.39,
      targetRuns: 180,
      lastSeq: 240,
      innings: [makeInnings({ inningsNumber: 2, status: 'completed', totalRuns: 180 })],
      recentBalls: [],
    };
    const cycle2SameSeqSnap: ReconcilableSnapshot = {
      ...cycle1Snap,
      cycleId: 'cycle-2',
      cycleNumber: 2,
      status: 'live',
      inningsNumber: 1,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      targetRuns: null,
      lastSeq: 240,
      innings: [makeInnings({ inningsNumber: 1, status: 'live', totalRuns: 0, legalBalls: 0 })],
    };
    // Higher cycleNumber with identical lastSeq MUST be accepted even with lower innings/status
    expect(shouldAcceptScorecardSnapshot(cycle1Snap, cycle2SameSeqSnap)).toBe(true);
    // Older cycleNumber with identical lastSeq arriving late MUST be rejected
    expect(shouldAcceptScorecardSnapshot(cycle2SameSeqSnap, cycle1Snap)).toBe(false);

    // Delayed WS event from older seq behind snapshot MUST NOT regress score
    const olderWs = makeBall({
      seq: 238,
      cycleId: 'cycle-2',
      inningsNumber: 1,
      score: {
        inningsNumber: 1,
        totalRuns: 50,
        wickets: 2,
        legalBalls: 30,
        overs: '5.0',
        runRate: 10,
      },
    });
    const freshSnap: ReconcilableSnapshot = {
      ...cycle2SameSeqSnap,
      totalRuns: 62,
      wickets: 2,
      legalBalls: 36,
      overs: '6.0',
      runRate: 10.33,
      lastSeq: 244,
    };
    const reconciled = reconcileLiveMatchState({
      snapshot: freshSnap,
      streamBalls: [olderWs],
      streamLastSeq: 238,
      streamLatestBall: olderWs,
    });
    expect(reconciled.source).toBe('snapshot');
    expect(reconciled.totalRuns).toBe(62);
    expect(reconciled.legalBalls).toBe(36);
    expect(reconciled.lastSeq).toBe(244);
    expect(reconciled.needsImmediateReconcile).toBe(false);
  });

  it('respects explicit custom maxWickets override and small-squad all-out threshold', () => {
    const customOverride: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'MUM vs DEL',
      status: 'live',
      oversPerInnings: 20,
      maxWickets: 5,
      inningsNumber: 1,
      totalRuns: 84,
      wickets: 5,
      legalBalls: 60,
      overs: '10.0',
      runRate: 8.4,
      lastSeq: 60,
      innings: [
        makeInnings({
          inningsNumber: 1,
          status: 'live',
          totalRuns: 84,
          wickets: 5,
          legalBalls: 60,
        }),
      ],
      recentBalls: [],
    };
    const s = reconcileLiveMatchState({
      snapshot: customOverride,
      streamBalls: [],
      streamLastSeq: 60,
      streamLatestBall: null,
    });
    expect(s.isInningsCompleted).toBe(true);
    expect(s.currentBatters).toEqual([]);
    expect(s.currentBowler).toBeNull();
    expect(s.currentPartnership).toBeNull();

    // Small 4-player squad without explicit override -> maxWickets = 3
    const smallSquadSnap: ReconcilableSnapshot = {
      ...customOverride,
      maxWickets: undefined,
      wickets: 3,
      innings: [
        makeInnings({
          inningsNumber: 1,
          status: 'live',
          totalRuns: 45,
          wickets: 3,
          legalBalls: 24,
          yetToBat: [
            { playerId: 'p3', name: 'P3', role: 'batter', jerseyNumber: 3 },
            { playerId: 'p4', name: 'P4', role: 'batter', jerseyNumber: 4 },
          ],
        }),
      ],
    };
    const sSmall = reconcileLiveMatchState({
      snapshot: smallSquadSnap,
      streamBalls: [],
      streamLastSeq: 24,
      streamLatestBall: null,
    });
    expect(sSmall.isInningsCompleted).toBe(true);
  });

  it('clears stale batters, bowler, and partnership when stream is ahead on wicket, odd run, non-striker run-out, or over end', () => {
    const baseSnap: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'MUM vs DEL',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 1,
      totalRuns: 20,
      wickets: 0,
      legalBalls: 10,
      overs: '1.4',
      runRate: 12,
      lastSeq: 10,
      innings: [
        makeInnings({
          inningsNumber: 1,
          status: 'live',
          totalRuns: 20,
          wickets: 0,
          legalBalls: 10,
          overs: '1.4',
          runRate: 12,
          strikerId: 'b1',
          nonStrikerId: 'b2',
          currentBowlerId: 'bw1',
          partnerships: [
            {
              wicketNumber: 1,
              batter1Id: 'b1',
              batter1Name: 'Aarav',
              batter2Id: 'b2',
              batter2Name: 'Vihaan',
              runs: 20,
              balls: 10,
              isCurrent: true,
            },
          ],
        }),
      ],
      recentBalls: [],
    };

    // 1.5 wicket dismisses striker b1 -> 20/1 must NOT show b1 batting or old 20-run partnership
    const wicketBall = makeBall({
      seq: 11,
      inningsNumber: 1,
      overNumber: 1,
      legalBallCount: 5,
      totalRuns: 0,
      batterRuns: 0,
      isWicket: true,
      wicketType: 'bowled',
      dismissedPlayerId: 'b1',
      score: {
        inningsNumber: 1,
        totalRuns: 20,
        wickets: 1,
        legalBalls: 11,
        overs: '1.5',
        runRate: 10.91,
      },
    });
    const afterWicket = reconcileLiveMatchState({
      snapshot: baseSnap,
      streamBalls: [wicketBall],
      streamLastSeq: 11,
      streamLatestBall: wicketBall,
    });
    expect(afterWicket.totalRuns).toBe(20);
    expect(afterWicket.wickets).toBe(1);
    expect(afterWicket.currentBatters).toEqual([]);
    expect(afterWicket.currentPartnership).toBeNull();
    expect(afterWicket.currentBowler).toBeNull();
    expect(afterWicket.creaseUpdating).toBe(true);
    expect(afterWicket.needsImmediateReconcile).toBe(true);

    // 2.0 end of over -> must NOT retain bowler Q (bw1)
    const endOverBall = makeBall({
      seq: 12,
      inningsNumber: 1,
      overNumber: 1,
      legalBallCount: 6,
      totalRuns: 1,
      batterRuns: 1,
      score: {
        inningsNumber: 1,
        totalRuns: 21,
        wickets: 0,
        legalBalls: 12,
        overs: '2.0',
        runRate: 10.5,
      },
    });
    const afterOver = reconcileLiveMatchState({
      snapshot: baseSnap,
      streamBalls: [endOverBall],
      streamLastSeq: 12,
      streamLatestBall: endOverBall,
    });
    expect(afterOver.overs).toBe('2.0');
    expect(afterOver.currentBowler).toBeNull();
    expect(afterOver.strikerId).toBeNull();
    expect(afterOver.creaseUpdating).toBe(true);
    expect(afterOver.needsImmediateReconcile).toBe(true);

    // Odd run (1.5): striker rotates -> uncertain crease cleared until REST catches up
    const oddRunBall = makeBall({
      seq: 11,
      inningsNumber: 1,
      overNumber: 1,
      legalBallCount: 5,
      totalRuns: 1,
      batterRuns: 1,
      score: {
        inningsNumber: 1,
        totalRuns: 21,
        wickets: 0,
        legalBalls: 11,
        overs: '1.5',
        runRate: 11.45,
      },
    });
    const afterOdd = reconcileLiveMatchState({
      snapshot: baseSnap,
      streamBalls: [oddRunBall],
      streamLastSeq: 11,
      streamLatestBall: oddRunBall,
    });
    expect(afterOdd.totalRuns).toBe(21);
    expect(afterOdd.strikerId).toBeNull();
    expect(afterOdd.currentBatters).toEqual([]);
    expect(afterOdd.creaseUpdating).toBe(true);

    // Non-striker run-out (1.5) -> dismissed b2 cleared, urgent reconcile triggered
    const nsRunOut = makeBall({
      seq: 11,
      inningsNumber: 1,
      overNumber: 1,
      legalBallCount: 5,
      totalRuns: 0,
      batterRuns: 0,
      isWicket: true,
      wicketType: 'run_out',
      dismissedPlayerId: 'b2',
      score: {
        inningsNumber: 1,
        totalRuns: 20,
        wickets: 1,
        legalBalls: 11,
        overs: '1.5',
        runRate: 10.91,
      },
    });
    const afterNsRo = reconcileLiveMatchState({
      snapshot: baseSnap,
      streamBalls: [nsRunOut],
      streamLastSeq: 11,
      streamLatestBall: nsRunOut,
    });
    expect(afterNsRo.wickets).toBe(1);
    expect(afterNsRo.currentBatters).toEqual([]);
    expect(afterNsRo.currentPartnership).toBeNull();
    expect(afterNsRo.needsImmediateReconcile).toBe(true);

    // Bowler change (bw2 != bw1) -> old bowler bw1 cleared, urgent reconcile triggered
    const bowlerChange = makeBall({
      seq: 11,
      inningsNumber: 1,
      overNumber: 1,
      legalBallCount: 5,
      bowlerId: 'bw2',
      totalRuns: 0,
      batterRuns: 0,
      score: {
        inningsNumber: 1,
        totalRuns: 20,
        wickets: 0,
        legalBalls: 11,
        overs: '1.5',
        runRate: 10.91,
      },
    });
    const afterBowler = reconcileLiveMatchState({
      snapshot: baseSnap,
      streamBalls: [bowlerChange],
      streamLastSeq: 11,
      streamLatestBall: bowlerChange,
    });
    expect(afterBowler.currentBowler).toBeNull();
    expect(afterBowler.creaseUpdating).toBe(true);
    expect(afterBowler.needsImmediateReconcile).toBe(true);
  });

  it('does not guess target 176 from lagging 19.5 first-innings snapshot (175) when Innings 2 starts, and drops untagged Innings 1 chips', () => {
    const laggingInn1: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'MUM vs DEL',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 1,
      totalRuns: 175,
      wickets: 6,
      legalBalls: 119,
      overs: '19.5',
      runRate: 8.82,
      lastSeq: 119,
      innings: [
        makeInnings({
          inningsNumber: 1,
          status: 'live',
          totalRuns: 175,
          wickets: 6,
          legalBalls: 119,
          overs: '19.5',
        }),
      ],
      // Untagged stale Innings 1 chip (no inningsNumber!)
      recentBalls: [{ seq: 119, totalRuns: 1, extraType: 'none', isWicket: false }],
    };
    const inn2FirstBall = makeBall({
      seq: 121,
      inningsNumber: 2,
      overNumber: 0,
      legalBallCount: 1,
      totalRuns: 1,
      batterRuns: 1,
      score: {
        inningsNumber: 2,
        totalRuns: 1,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        runRate: 6,
      },
    });
    const state = reconcileLiveMatchState({
      snapshot: laggingInn1,
      streamBalls: [inn2FirstBall],
      streamLastSeq: 121,
      streamLatestBall: inn2FirstBall,
    });
    expect(state.inningsNumber).toBe(2);
    expect(state.totalRuns).toBe(1);
    expect(state.targetRuns).toBeNull();
    expect(state.runsNeeded).toBeNull();
    expect(state.requiredRunRate).toBeNull();
    expect(state.chaseTargetUnknown).toBe(true);
    expect(state.needsImmediateReconcile).toBe(true);
    expect(state.recentBalls.map((b) => b.seq)).toEqual([121]);
  });

  it('keeps displayed score lastSeq separate from stream recoveryCursorSeq on scoreless replay', () => {
    const snap: ReconcilableSnapshot = {
      matchId: 'demo',
      cycleId: 'cycle-1',
      title: 'MUM vs DEL',
      status: 'live',
      oversPerInnings: 20,
      inningsNumber: 1,
      totalRuns: 100,
      wickets: 2,
      legalBalls: 60,
      overs: '10.0',
      runRate: 10,
      lastSeq: 60,
      innings: [makeInnings({ inningsNumber: 1, totalRuns: 100, wickets: 2, legalBalls: 60 })],
      recentBalls: [makeBall({ seq: 60, inningsNumber: 1 })],
    };
    const scorelessBall = {
      ...makeBall({ seq: 65, inningsNumber: 1, replayed: true }),
      score: undefined as never,
    };
    const state = reconcileLiveMatchState({
      snapshot: snap,
      streamBalls: [scorelessBall],
      streamLastSeq: 65,
      streamLatestBall: scorelessBall,
    });
    expect(state.source).toBe('snapshot');
    expect(state.totalRuns).toBe(100);
    expect(state.lastSeq).toBe(60);
    expect(state.recoveryCursorSeq).toBe(65);
    expect(state.recentBalls.map((b) => b.seq)).toEqual([60]);

    const caughtUp = reconcileLiveMatchState({
      snapshot: { ...snap, lastSeq: 65, totalRuns: 105, legalBalls: 65, overs: '10.5' },
      streamBalls: [scorelessBall],
      streamLastSeq: 65,
      streamLatestBall: scorelessBall,
    });
    expect(caughtUp.recentBalls.map((b) => b.seq)).toEqual([65, 60]);
  });
});
