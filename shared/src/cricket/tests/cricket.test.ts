import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  calculateEconomy,
  calculatePredictionPoints,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  createMatchState,
  formatOvers,
  getRunsBucket,
  replayDeliveries,
  type DeliveryEventInput,
  type MatchState,
  type PredictionBucket,
} from '../index.js';

const HOME = Array.from({ length: 11 }, (_, i) => `H${i + 1}`);
const AWAY = Array.from({ length: 11 }, (_, i) => `A${i + 1}`);

function newMatch(oversPerInnings = 20, maxOversPerBowler?: number): MatchState {
  return createMatchState({
    matchId: 'test-match',
    homeTeamId: 'HOME',
    awayTeamId: 'AWAY',
    homePlayerIds: HOME,
    awayPlayerIds: AWAY,
    oversPerInnings,
    maxOversPerBowler,
  });
}

function ball(
  state: MatchState,
  overrides: Partial<DeliveryEventInput> = {},
  bowlerId = AWAY[0]!,
): DeliveryEventInput {
  return {
    strikerId: state.currentInnings.strikerId,
    nonStrikerId: state.currentInnings.nonStrikerId,
    bowlerId: state.currentInnings.currentOver.bowlerId ?? bowlerId,
    batterRuns: 0,
    extraType: 'none',
    extraRuns: 0,
    ...overrides,
  };
}

function assertInvariants(state: MatchState): void {
  const inn = state.currentInnings;
  expect(inn.totalRuns).toBe(inn.batterRunsTotal + inn.extras.total);
  expect(inn.wickets).toBeLessThanOrEqual(state.config.maxWickets);
  expect(inn.legalBalls).toBeLessThanOrEqual(
    state.config.oversPerInnings * state.config.ballsPerOver,
  );
  expect(inn.strikerId).not.toBe(inn.nonStrikerId);
  expect(Number.isNaN(calculateRunRate(inn.totalRuns, inn.legalBalls))).toBe(false);
  expect(Number.isFinite(calculateRunRate(inn.totalRuns, inn.legalBalls))).toBe(true);
  for (const b of Object.values(inn.batters)) {
    expect(b.runs).toBeGreaterThanOrEqual(0);
    expect(b.ballsFaced).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(calculateStrikeRate(b.runs, b.ballsFaced))).toBe(false);
  }
  for (const bw of Object.values(inn.bowlers)) {
    expect(bw.legalBalls).toBeGreaterThanOrEqual(0);
    expect(bw.runsConceded).toBeGreaterThanOrEqual(0);
    expect(bw.wickets).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(calculateEconomy(bw.runsConceded, bw.legalBalls))).toBe(false);
  }
}

describe('Cricket Scoring Engine — Mandatory Regression Fixture', () => {
  it('scores: Single, Wide, No-ball+4, Dot, Double, Single, Four, Dot exactly', () => {
    let state = newMatch();
    const events = [];

    const seq: Array<Partial<DeliveryEventInput>> = [
      { batterRuns: 1 }, // Single
      { extraType: 'wide', extraRuns: 1 }, // Wide
      { extraType: 'no_ball', extraRuns: 1, batterRuns: 4, boundary: 'four' }, // No-ball + Four
      { batterRuns: 0 }, // Dot (consumes free hit!)
      { batterRuns: 2 }, // Double
      { batterRuns: 1 }, // Single
      { batterRuns: 4, boundary: 'four' }, // Four
      { batterRuns: 0 }, // Dot (completes over!)
    ];

    for (let i = 0; i < seq.length; i++) {
      const res = applyDelivery(state, ball(state, { ...seq[i], seq: i + 1 }));
      state = res.state;
      events.push(...res.events);
      assertInvariants(state);
    }

    const inn = state.currentInnings;
    expect(inn.totalRuns).toBe(14);
    expect(inn.legalBalls).toBe(6);
    expect(inn.totalDeliveryEvents).toBe(8);
    expect(formatOvers(inn.legalBalls)).toBe('1.0');
    expect(inn.extras.total).toBe(2);
    expect(calculateRunRate(inn.totalRuns, inn.legalBalls)).toBe(14);
    expect(getRunsBucket(14)).toBe('11+');

    const overCompleted = events.find((e) => e.type === 'OVER_COMPLETED');
    expect(overCompleted).toEqual(
      expect.objectContaining({
        type: 'OVER_COMPLETED',
        overNumber: 0,
        overRuns: 14,
        bucket: '11+',
        isMaiden: false,
      }),
    );
  });
});

describe('Cricket Scoring Engine — Deliveries, Extras & Strike Rotation', () => {
  it('handles dots, singles, doubles, triples, fours, sixes and immutability', () => {
    const initial = newMatch();
    const snapshot = JSON.stringify(initial);

    let s = applyDelivery(initial, ball(initial, { batterRuns: 0 })).state;
    expect(JSON.stringify(initial)).toBe(snapshot); // input never mutated
    expect(s.currentInnings.strikerId).toBe('H1');

    s = applyDelivery(s, ball(s, { batterRuns: 1 })).state;
    expect(s.currentInnings.strikerId).toBe('H2');

    s = applyDelivery(s, ball(s, { batterRuns: 2 })).state;
    expect(s.currentInnings.strikerId).toBe('H2');

    s = applyDelivery(s, ball(s, { batterRuns: 3 })).state;
    expect(s.currentInnings.strikerId).toBe('H1');

    s = applyDelivery(s, ball(s, { batterRuns: 4, boundary: 'four' })).state;
    expect(s.currentInnings.strikerId).toBe('H1');

    s = applyDelivery(s, ball(s, { batterRuns: 6, boundary: 'six' })).state;
    expect(s.currentInnings.totalRuns).toBe(16);
    expect(s.currentInnings.legalBalls).toBe(6);
    // End of over swaps strike from H1 -> H2
    expect(s.currentInnings.strikerId).toBe('H2');
    assertInvariants(s);
  });

  it('handles consecutive wides, multiple wides, byes, leg-byes and odd run on final ball', () => {
    let s = newMatch();
    s = applyDelivery(s, ball(s, { extraType: 'wide', extraRuns: 1 })).state;
    s = applyDelivery(s, ball(s, { extraType: 'wide', extraRuns: 2 })).state; // 1 penalty + 1 crossed
    expect(s.currentInnings.legalBalls).toBe(0);
    expect(s.currentInnings.extras.wides).toBe(3);
    expect(s.currentInnings.strikerId).toBe('H2'); // crossed on 2nd wide

    s = applyDelivery(s, ball(s, { extraType: 'bye', extraRuns: 1 })).state;
    expect(s.currentInnings.strikerId).toBe('H1');
    s = applyDelivery(s, ball(s, { extraType: 'leg_bye', extraRuns: 2 })).state;
    expect(s.currentInnings.strikerId).toBe('H1');

    // Fill to 5 legal balls, then score a single on final ball -> rotates twice = stays same striker!
    for (let i = 0; i < 3; i++) {
      s = applyDelivery(s, ball(s, { batterRuns: 0 })).state;
    }
    const beforeFinal = s.currentInnings.strikerId;
    s = applyDelivery(s, ball(s, { batterRuns: 1 })).state;
    expect(s.currentInnings.legalBalls).toBe(6);
    expect(s.currentInnings.strikerId).toBe(beforeFinal);
    // Byes & leg-byes NOT charged to bowler
    expect(s.currentInnings.bowlers[AWAY[0]!]?.runsConceded).toBe(4); // 3 wides + 1 run
    assertInvariants(s);
  });

  it('formats overs with integer math only and handles zero legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(17)).toBe('2.5');
    expect(formatOvers(18)).toBe('3.0');
    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateEconomy(0, 0)).toBe(0);
    expect(calculateRequiredRunRate(150, 150, 10)).toBe(0);
    expect(calculateRequiredRunRate(150, 140, 0)).toBe(0);
    expect(calculateRequiredRunRate(150, 138, 12)).toBe(6);
  });
});

describe('Cricket Scoring Engine — Wickets, Free Hits & Bowler Rules', () => {
  it('enforces free hit award, carry through wide, illegal dismissals, run-out allowed, and consume', () => {
    let s = newMatch();
    const nb = applyDelivery(s, ball(s, { extraType: 'no_ball', extraRuns: 1, batterRuns: 0 }));
    s = nb.state;
    expect(s.currentInnings.freeHitActive).toBe(true);
    expect(nb.events.some((e) => e.type === 'FREE_HIT_AWARDED')).toBe(true);

    // Wide carries free hit forward
    s = applyDelivery(s, ball(s, { extraType: 'wide', extraRuns: 1 })).state;
    expect(s.currentInnings.freeHitActive).toBe(true);

    // Caught / bowled / lbw rejected on free hit
    expect(() =>
      applyDelivery(
        s,
        ball(s, {
          isWicket: true,
          wicketType: 'caught',
          dismissedPlayerId: s.currentInnings.strikerId,
        }),
      ),
    ).toThrow(/not allowed on a free hit/);

    // Invalid dismissal rejected on no-ball
    expect(() =>
      applyDelivery(
        s,
        ball(s, {
          extraType: 'no_ball',
          extraRuns: 1,
          isWicket: true,
          wicketType: 'bowled',
          dismissedPlayerId: s.currentInnings.strikerId,
        }),
      ),
    ).toThrow(/not allowed on a no-ball/);

    // Run-out IS valid on free hit and consumes it
    const ro = applyDelivery(
      s,
      ball(s, {
        isWicket: true,
        wicketType: 'run_out',
        dismissedPlayerId: s.currentInnings.nonStrikerId,
      }),
    );
    s = ro.state;
    expect(s.currentInnings.freeHitActive).toBe(false);
    expect(s.currentInnings.wickets).toBe(1);
    expect(s.currentInnings.bowlers[AWAY[0]!]?.wickets).toBe(0); // run-out not credited to bowler
    expect(ro.events.some((e) => e.type === 'FREE_HIT_CONSUMED')).toBe(true);
  });

  it('supports stumping on wide, bowled, caught, maiden over, consecutive/max bowler checks', () => {
    let s = newMatch(2, 1);

    // Stumping on wide credits bowler
    s = applyDelivery(
      s,
      ball(s, {
        extraType: 'wide',
        extraRuns: 1,
        isWicket: true,
        wicketType: 'stumped',
        dismissedPlayerId: s.currentInnings.strikerId,
      }),
    ).state;
    expect(s.currentInnings.bowlers[AWAY[0]!]?.wickets).toBe(1);

    // Bowled + caught on legal balls
    s = applyDelivery(
      s,
      ball(s, {
        isWicket: true,
        wicketType: 'bowled',
        dismissedPlayerId: s.currentInnings.strikerId,
      }),
    ).state;
    s = applyDelivery(
      s,
      ball(s, {
        isWicket: true,
        wicketType: 'caught',
        dismissedPlayerId: s.currentInnings.strikerId,
      }),
    ).state;
    for (let i = 0; i < 4; i++) {
      s = applyDelivery(s, ball(s, { batterRuns: 0 })).state;
    }

    // Cannot bowl consecutive over or exceed max overs
    expect(() => applyDelivery(s, ball(s, {}, AWAY[0]!))).toThrow(
      /consecutive overs|maximum allowed overs/,
    );

    // Maiden over with AWAY[1]
    for (let i = 0; i < 6; i++) {
      s = applyDelivery(s, ball(s, { batterRuns: 0 }, AWAY[1]!)).state;
    }
    expect(s.firstInnings?.bowlers[AWAY[1]!]?.maidens).toBe(1);
    expect(s.currentInnings.inningsNumber).toBe(2);
    expect(s.currentInnings.targetRuns).toBe(2);
  });
});

describe('Cricket Scoring Engine — Match Outcomes, Predictions & Replay', () => {
  it('handles 10th wicket all out, successful chase via winning wide, defence, and tie', () => {
    // 1) All out ends innings 1 (rotate bowler for over 2)
    let s = newMatch(2);
    for (let i = 0; i < 10; i++) {
      const bowlerId = i < 6 ? AWAY[0]! : AWAY[1]!;
      s = applyDelivery(
        s,
        ball(
          s,
          {
            isWicket: true,
            wicketType: 'bowled',
            dismissedPlayerId: s.currentInnings.strikerId,
          },
          bowlerId,
        ),
      ).state;
    }
    expect(s.firstInnings?.completed).toBe(true);
    expect(s.firstInnings?.completionReason).toBe('all_out');
    expect(s.currentInnings.targetRuns).toBe(1);

    // 2) Winning wide finishes match
    const chase = applyDelivery(s, ball(s, { extraType: 'wide', extraRuns: 1 }, HOME[0]!));
    expect(chase.state.phase).toBe('completed');
    expect(chase.state.result?.type).toBe('wickets');
    expect(chase.state.result?.winnerTeamId).toBe('AWAY');
    expect(() => applyDelivery(chase.state, ball(chase.state, {}, HOME[0]!))).toThrow(
      /after match is completed/,
    );

    // 3) Tie in 1-over match
    let tieMatch = newMatch(1);
    for (let i = 0; i < 6; i++) {
      tieMatch = applyDelivery(tieMatch, ball(tieMatch, { batterRuns: 1 }, AWAY[0]!)).state;
    }
    for (let i = 0; i < 6; i++) {
      tieMatch = applyDelivery(tieMatch, ball(tieMatch, { batterRuns: 1 }, HOME[0]!)).state;
    }
    expect(tieMatch.phase).toBe('completed');
    expect(tieMatch.result?.type).toBe('tie');

    // 4) Defending team victory by runs
    let defMatch = newMatch(1);
    defMatch = applyDelivery(defMatch, ball(defMatch, { batterRuns: 4 }, AWAY[0]!)).state;
    for (let i = 0; i < 5; i++) {
      defMatch = applyDelivery(defMatch, ball(defMatch, { batterRuns: 0 }, AWAY[0]!)).state;
    }
    for (let i = 0; i < 6; i++) {
      defMatch = applyDelivery(defMatch, ball(defMatch, { batterRuns: 0 }, HOME[0]!)).state;
    }
    expect(defMatch.phase).toBe('completed');
    expect(defMatch.result?.type).toBe('runs');
    expect(defMatch.result?.margin).toBe(4);
  });

  it('scores all 9 prediction bucket combinations and bucket boundaries', () => {
    expect(getRunsBucket(0)).toBe('0-5');
    expect(getRunsBucket(5)).toBe('0-5');
    expect(getRunsBucket(6)).toBe('6-10');
    expect(getRunsBucket(10)).toBe('6-10');
    expect(getRunsBucket(11)).toBe('11+');
    expect(getRunsBucket(36)).toBe('11+');

    const buckets: PredictionBucket[] = ['0-5', '6-10', '11+'];
    const expected: Record<PredictionBucket, Record<PredictionBucket, number>> = {
      '0-5': { '0-5': 10, '6-10': 3, '11+': 0 },
      '6-10': { '0-5': 3, '6-10': 10, '11+': 3 },
      '11+': { '0-5': 0, '6-10': 3, '11+': 10 },
    };
    for (const p of buckets) {
      for (const a of buckets) {
        expect(calculatePredictionPoints(p, a)).toBe(expected[p][a]);
      }
    }
  });

  it('replays deterministically and detects duplicate and missing sequences', () => {
    const initial = newMatch(2);
    const history: DeliveryEventInput[] = [];
    let s = initial;

    for (let seq = 1; seq <= 8; seq++) {
      const bowlerId = seq <= 6 ? AWAY[0]! : AWAY[1]!;
      const d = ball(s, { seq, batterRuns: seq % 3 === 0 ? 4 : 1 }, bowlerId);
      history.push(d);
      s = applyDelivery(s, d).state;
    }

    const replayed = replayDeliveries(initial, history, { requireContiguousSeq: true });
    expect(replayed.state).toEqual(s);

    // Duplicate seq rejected
    const dupHistory = [...history, { ...history[history.length - 1]!, seq: 8 }];
    expect(() => replayDeliveries(initial, dupHistory, { requireContiguousSeq: true })).toThrow(
      /Duplicate/,
    );

    // Missing seq rejected
    const gapHistory = [...history.slice(0, 3), ...history.slice(4)];
    expect(() => replayDeliveries(initial, gapHistory, { requireContiguousSeq: true })).toThrow(
      /Missing delivery/,
    );
  });

  it('satisfies invariants across a full simulated deterministic match & benchmarks 10k balls', () => {
    const start = performance.now();
    let totalBallsProcessed = 0;

    for (let matchNum = 0; matchNum < 85; matchNum++) {
      let s = newMatch(10, 4);
      let seq = 1;
      while (s.phase !== 'completed' && totalBallsProcessed < 10_000) {
        const bowlerIdx = Math.floor(s.currentInnings.currentOver.overNumber) % 5;
        const bowlingSquad = s.currentInnings.bowlingSquad;
        const bowlerId = bowlingSquad[bowlerIdx]!;
        const r = (seq + matchNum) % 7;
        const d: DeliveryEventInput =
          r === 6
            ? ball(s, { seq, extraType: 'wide', extraRuns: 1 }, bowlerId)
            : ball(s, { seq, batterRuns: r === 5 ? 6 : r === 4 ? 4 : r % 3 }, bowlerId);
        s = applyDelivery(s, d).state;
        seq += 1;
        totalBallsProcessed += 1;
      }
      assertInvariants(s);
    }

    const elapsedMs = performance.now() - start;
    expect(totalBallsProcessed).toBeGreaterThanOrEqual(9000);
    // Pure engine should easily process ~10,000 deliveries in under 2 seconds
    expect(elapsedMs).toBeLessThan(2000);
  });

  it('covers remaining dismissals (lbw, hit_wicket), run_out crossing, and snapshot recovery', () => {
    let s = newMatch(2);

    // LBW credits bowler
    const lbw = applyDelivery(
      s,
      ball(s, {
        seq: 1,
        isWicket: true,
        wicketType: 'lbw',
        dismissedPlayerId: s.currentInnings.strikerId,
      }),
    );
    s = lbw.state;
    expect(s.currentInnings.bowlers[AWAY[0]!]?.wickets).toBe(1);
    expect(lbw.events.some((e) => e.type === 'WICKET' && e.wicketType === 'lbw')).toBe(true);

    // Hit wicket credits bowler
    const hw = applyDelivery(
      s,
      ball(s, {
        seq: 2,
        isWicket: true,
        wicketType: 'hit_wicket',
        dismissedPlayerId: s.currentInnings.strikerId,
      }),
    );
    s = hw.state;
    expect(s.currentInnings.bowlers[AWAY[0]!]?.wickets).toBe(2);

    // Take a mid-match snapshot after seq 2
    const snapshot = structuredClone(s);

    // Run-out with battersCrossed
    const after3 = applyDelivery(
      s,
      ball(s, {
        seq: 3,
        completedRuns: 1,
        isWicket: true,
        wicketType: 'run_out',
        dismissedPlayerId: s.currentInnings.nonStrikerId,
        battersCrossed: true,
      }),
    );
    const after4 = applyDelivery(after3.state, ball(after3.state, { seq: 4, batterRuns: 4 }));

    // Replay ONLY deliveries 3 & 4 from snapshot -> must match incrementally
    const recovered = replayDeliveries(
      snapshot,
      [
        ball(snapshot, {
          seq: 3,
          completedRuns: 1,
          isWicket: true,
          wicketType: 'run_out',
          dismissedPlayerId: snapshot.currentInnings.nonStrikerId,
          battersCrossed: true,
        }),
        ball(after3.state, { seq: 4, batterRuns: 4 }),
      ],
      { requireContiguousSeq: true },
    );

    expect(recovered.state).toEqual(after4.state);
    assertInvariants(recovered.state);
  });

  it('emits OVER_STARTED exactly once per over including when first ball is a wide or no-ball', () => {
    let s = newMatch(2);
    const over0Events = [];

    // First ball is a wide -> must emit OVER_STARTED once
    const w = applyDelivery(s, ball(s, { seq: 1, extraType: 'wide', extraRuns: 1 }));
    s = w.state;
    over0Events.push(...w.events);

    // Next ball is a no-ball + 1 bye -> must NOT emit OVER_STARTED again
    const nb = applyDelivery(
      s,
      ball(s, {
        seq: 2,
        extraType: 'no_ball',
        extraRuns: 2,
        secondaryExtraType: 'bye',
        secondaryExtraRuns: 1,
      }),
    );
    s = nb.state;
    over0Events.push(...nb.events);
    expect(s.currentInnings.strikerId).toBe('H2'); // rotated from 1 completed bye off no-ball
    expect(s.currentInnings.freeHitActive).toBe(true);
    expect(s.currentInnings.extras.noBalls).toBe(1);
    expect(s.currentInnings.extras.byes).toBe(1);
    expect(s.currentInnings.bowlers[AWAY[0]!]?.runsConceded).toBe(2); // 1 wide + 1 no-ball penalty (bye excluded)

    // Complete remaining 6 legal balls -> still only 1 OVER_STARTED for over 0
    for (let i = 0; i < 6; i++) {
      const r = applyDelivery(s, ball(s, { seq: 3 + i, batterRuns: 0 }));
      s = r.state;
      over0Events.push(...r.events);
    }

    const starts0 = over0Events.filter((e) => e.type === 'OVER_STARTED' && e.overNumber === 0);
    expect(starts0).toHaveLength(1);

    // Start over 1 with a no-ball -> emits OVER_STARTED for overNumber 1
    const over1First = applyDelivery(
      s,
      ball(s, { seq: 9, extraType: 'no_ball', extraRuns: 1 }, AWAY[1]!),
    );
    expect(
      over1First.events.filter((e) => e.type === 'OVER_STARTED' && e.overNumber === 1),
    ).toHaveLength(1);
  });

  it('validates nextBatterId roster, prevents skipping batters, checks expectedStartSeq, and round-trips JSON', () => {
    const initial = newMatch(2);

    // Reject opposing team player as nextBatterId
    expect(() =>
      applyDelivery(
        initial,
        ball(initial, {
          seq: 1,
          isWicket: true,
          wicketType: 'bowled',
          dismissedPlayerId: 'H1',
          nextBatterId: 'A5',
        }),
      ),
    ).toThrow(/batting team roster/);

    // Explicit H5 coming in first must NOT permanently skip H3 on the next wicket
    const w1 = applyDelivery(
      initial,
      ball(initial, {
        seq: 1,
        isWicket: true,
        wicketType: 'bowled',
        dismissedPlayerId: 'H1',
        nextBatterId: 'H5',
      }),
    );
    expect(w1.state.currentInnings.strikerId).toBe('H5');

    const w2 = applyDelivery(
      w1.state,
      ball(w1.state, {
        seq: 2,
        isWicket: true,
        wicketType: 'bowled',
        dismissedPlayerId: 'H5',
      }),
    );
    expect(w2.state.currentInnings.strikerId).toBe('H3'); // H3 is NOT skipped!

    // JSON serialization round-trip preserves exact state
    const serialized = JSON.parse(JSON.stringify(w2.state)) as MatchState;
    expect(serialized).toEqual(w2.state);

    // Missing first delivery detected via expectedStartSeq
    expect(() =>
      replayDeliveries(initial, [ball(initial, { seq: 2, batterRuns: 1 })], {
        requireContiguousSeq: true,
        expectedStartSeq: 1,
      }),
    ).toThrow(/Missing first delivery/);

    // No-ball + leg-bye attribution check
    const nblb = applyDelivery(
      initial,
      ball(initial, {
        seq: 1,
        extraType: 'no_ball',
        extraRuns: 3,
        secondaryExtraType: 'leg_bye',
        secondaryExtraRuns: 2,
      }),
    );
    expect(nblb.state.currentInnings.totalRuns).toBe(3);
    expect(nblb.state.currentInnings.extras.noBalls).toBe(1);
    expect(nblb.state.currentInnings.extras.legByes).toBe(2);
    expect(nblb.state.currentInnings.bowlers[AWAY[0]!]?.runsConceded).toBe(1);
    expect(nblb.state.currentInnings.strikerId).toBe('H1'); // even 2 leg-byes -> retains strike
  });
});
