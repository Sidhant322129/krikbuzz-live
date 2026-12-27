import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import {
  createSnapshotRepository,
  SnapshotDomainError,
} from '../repositories/snapshot.repository.js';
import { createLogger } from '../utils/logger.js';

describe('Historical Snapshot & pinned Ask API (Match Time Machine)', () => {
  it('validates seq query param and returns read-only historical snapshot', async () => {
    const getSnapshotAtSeq = vi.fn(async (matchId: string, seq: number) => {
      if (seq > 100) {
        throw new SnapshotDomainError(404, 'FUTURE_SEQ', 'Not bowled yet');
      }
      return {
        matchId,
        title: 'Alpha vs Beta',
        seq,
        liveLastSeq: 100,
        cycleId: 'c1',
        cycleNumber: 1,
        isCurrentCycle: true,
        inningsNumber: 1 as const,
        battingTeamCode: 'ALP',
        bowlingTeamCode: 'BET',
        totalRuns: 45,
        wickets: 2,
        legalBalls: 24,
        overs: '4.0',
        runRate: 11.25,
        targetRuns: null,
        requiredRunRate: null,
        battersAtCrease: [],
        currentBowler: null,
        partnership: null,
        delivery: {
          seq,
          cycleId: 'c1',
          cycleNumber: 1,
          inningsNumber: 1 as const,
          overNumber: 3,
          deliveryIndex: 6,
          legalBallCount: 6,
          strikerName: 'Batter A',
          nonStrikerName: 'Batter B',
          bowlerName: 'Bowler C',
          dismissedPlayerName: 'Batter A',
          batterRuns: 0,
          extraRuns: 0,
          extraType: 'none' as const,
          secondaryExtraType: 'none' as const,
          secondaryExtraRuns: 0,
          totalRuns: 0,
          isLegalDelivery: true,
          isWicket: true,
          wicketType: 'bowled',
          boundaryType: 'none' as const,
          freeHitDelivery: false,
          bowledAt: '2026-12-24T00:00:00.000Z',
          commentaryText: '3.6: WICKET! Bowler C dismisses Batter A (bowled).',
          commentarySource: 'fallback' as const,
        },
      };
    });

    const answerQuestion = vi.fn(
      async (_matchId: string, _q: string, opts?: { asOfSeq?: number }) => ({
        answer: `As of seq #${opts?.asOfSeq} — Innings 1: 45/2 in 4.0 overs (CRR 11.25).`,
        intent: 'current_score' as const,
        source: 'direct_db' as const,
        evidence: {
          matchId: 'demo',
          cycleId: 'c1',
          inningsNumber: 1,
          verifiedThroughSeq: opts?.asOfSeq ?? 100,
          asOfSeq: opts?.asOfSeq ?? null,
          isHistorical: Boolean(opts?.asOfSeq),
          toolName: 'getCurrentScore',
          refs: ['innings:1', `seq:${opts?.asOfSeq ?? 100}`],
        },
      }),
    );

    const app = createApp({
      nodeEnv: 'test',
      logger: createLogger('silent'),
      snapshotRepository: { getSnapshotAtSeq },
      askService: { answerQuestion },
    });

    const bad = await request(app).get('/api/matches/demo/snapshot?seq=abc');
    expect(bad.status).toBe(400);

    const future = await request(app).get('/api/matches/demo/snapshot?seq=150');
    expect(future.status).toBe(404);
    expect(future.body.code).toBe('FUTURE_SEQ');

    const ok = await request(app).get('/api/matches/demo/snapshot?seq=42');
    expect(ok.status).toBe(200);
    expect(ok.body.seq).toBe(42);
    expect(ok.body.totalRuns).toBe(45);
    expect(ok.body.delivery.isWicket).toBe(true);

    const askRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the score?', asOfSeq: 42 });
    expect(askRes.status).toBe(200);
    expect(askRes.body.answer).toContain('As of seq #42');
    expect(askRes.body.evidence.verifiedThroughSeq).toBe(42);
    expect(answerQuestion).toHaveBeenCalledWith('demo', 'What is the score?', { asOfSeq: 42 });
  });

  it('reconstructs historical completion, between-overs null bowler, and delivery bowler independently of live state', async () => {
    const players = [
      { id: 'a1', team_id: 'ta', name: 'A1', role: 'batter', jersey_number: 1 },
      { id: 'a2', team_id: 'ta', name: 'A2', role: 'batter', jersey_number: 2 },
      { id: 'a3', team_id: 'ta', name: 'A3', role: 'batter', jersey_number: 3 },
      { id: 'b1', team_id: 'tb', name: 'B1', role: 'bowler', jersey_number: 11 },
    ];
    const mkRow = (overrides: Record<string, unknown>) => ({
      seq: '1',
      over_number: 0,
      delivery_index: 1,
      legal_ball_count: 1,
      striker_id: 'a1',
      non_striker_id: 'a2',
      bowler_id: 'b1',
      batter_runs: 1,
      extra_runs: 0,
      extra_type: 'none',
      secondary_extra_type: 'none',
      secondary_extra_runs: 0,
      total_runs: 1,
      is_wicket: false,
      wicket_type: null,
      dismissed_player_id: null,
      is_legal_delivery: true,
      completed_runs: null,
      batters_crossed: false,
      boundary_type: 'none',
      next_batter_id: null,
      free_hit_delivery: false,
      bowled_at: new Date('2026-12-27T00:00:00.000Z'),
      commentary_text: null,
      commentary_source: 'none',
      ...overrides,
    });

    const sixBallOver = [1, 2, 3, 4, 5, 6].map((d) =>
      mkRow({
        seq: String(d),
        delivery_index: d,
        legal_ball_count: d,
        batter_runs: 1,
        total_runs: 1,
      }),
    );
    // 1-over innings scenarios:
    // Scenario 1: seq=6 (completed overs, 6 legal balls in a 1-over innings)
    // Scenario 2: seq=6 (between overs, 6 legal balls in a 2-over innings)
    // Scenario 3: seq=2 (target chased mid-over)
    // Scenario 4: seq=2 (all out with 3-player squad -> maxWickets=2)
    let scenario: 'overs_done' | 'between_overs' | 'chased' | 'all_out' = 'between_overs';

    const fakePool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM matches m')) {
          return {
            rows: [
              {
                id: 'demo',
                title: 'Alpha vs Beta',
                overs_per_innings: scenario === 'overs_done' ? 1 : 2,
                last_seq: '20',
                current_cycle_id: 'c2',
                home_team_id: 'ta',
                home_short_code: 'ALP',
                home_name: 'Alpha',
                home_primary_color: '#111111',
                away_team_id: 'tb',
                away_short_code: 'BET',
                away_name: 'Beta',
                away_primary_color: '#222222',
              },
            ],
          };
        }
        if (sql.includes('FROM balls b') && sql.includes('LEFT JOIN ball_commentary')) {
          const anchor =
            scenario === 'chased'
              ? mkRow({
                  seq: '2',
                  delivery_index: 2,
                  legal_ball_count: 2,
                  batter_runs: 4,
                  total_runs: 4,
                  boundary_type: 'four',
                })
              : scenario === 'all_out'
                ? mkRow({
                    seq: '2',
                    delivery_index: 2,
                    legal_ball_count: 2,
                    batter_runs: 0,
                    total_runs: 0,
                    is_wicket: true,
                    wicket_type: 'bowled',
                    dismissed_player_id: 'a3',
                  })
                : sixBallOver[5]!;
          return {
            rows: [
              {
                id: `ball-${anchor.seq}`,
                match_cycle_id: 'c1',
                cycle_number: 1,
                innings_id: 'inn1',
                innings_number: scenario === 'chased' ? 2 : 1,
                batting_team_id: 'ta',
                bowling_team_id: 'tb',
                target_runs: scenario === 'chased' ? 5 : null,
                ...anchor,
              },
            ],
          };
        }
        if (sql.includes('FROM players')) {
          return { rows: players };
        }
        if (scenario === 'chased') {
          return {
            rows: [
              mkRow({
                seq: '1',
                delivery_index: 1,
                legal_ball_count: 1,
                batter_runs: 1,
                total_runs: 1,
              }),
              mkRow({
                seq: '2',
                delivery_index: 2,
                legal_ball_count: 2,
                batter_runs: 4,
                total_runs: 4,
                boundary_type: 'four',
              }),
            ],
          };
        }
        if (scenario === 'all_out') {
          return {
            rows: [
              mkRow({
                seq: '1',
                delivery_index: 1,
                legal_ball_count: 1,
                batter_runs: 0,
                total_runs: 0,
                is_wicket: true,
                wicket_type: 'bowled',
                dismissed_player_id: 'a1',
                next_batter_id: 'a3',
              }),
              mkRow({
                seq: '2',
                delivery_index: 2,
                legal_ball_count: 2,
                striker_id: 'a3',
                batter_runs: 0,
                total_runs: 0,
                is_wicket: true,
                wicket_type: 'bowled',
                dismissed_player_id: 'a3',
              }),
            ],
          };
        }
        return { rows: sixBallOver };
      }),
    };

    // Between overs in a 2-over innings: active batters stay, currentBowler is null, delivery.bowlerName is preserved!
    scenario = 'between_overs';
    const betweenRepo = createSnapshotRepository(fakePool as never);
    const betweenSnap = await betweenRepo.getSnapshotAtSeq('demo', 6);
    expect(betweenSnap.battersAtCrease).toHaveLength(2);
    expect(betweenSnap.currentBowler).toBeNull();
    expect(betweenSnap.delivery.bowlerName).toBe('B1');

    // Completed overs in a 1-over innings: crease, bowler, partnership cleared; delivery.bowlerName preserved!
    scenario = 'overs_done';
    const doneRepo = createSnapshotRepository(fakePool as never);
    const doneSnap = await doneRepo.getSnapshotAtSeq('demo', 6);
    expect(doneSnap.battersAtCrease).toEqual([]);
    expect(doneSnap.currentBowler).toBeNull();
    expect(doneSnap.partnership).toBeNull();
    expect(doneSnap.delivery.bowlerName).toBe('B1');

    // Successful chase mid-over: crease, bowler, partnership, requiredRunRate cleared; delivery.bowlerName preserved!
    scenario = 'chased';
    const chaseRepo = createSnapshotRepository(fakePool as never);
    const chaseSnap = await chaseRepo.getSnapshotAtSeq('demo', 2);
    expect(chaseSnap.battersAtCrease).toEqual([]);
    expect(chaseSnap.currentBowler).toBeNull();
    expect(chaseSnap.partnership).toBeNull();
    expect(chaseSnap.requiredRunRate).toBeNull();
    expect(chaseSnap.delivery.bowlerName).toBe('B1');

    // All-out (2 wickets with 3-player squad): crease, bowler, partnership cleared; delivery.bowlerName preserved!
    scenario = 'all_out';
    const allOutRepo = createSnapshotRepository(fakePool as never);
    const allOutSnap = await allOutRepo.getSnapshotAtSeq('demo', 2);
    expect(allOutSnap.battersAtCrease).toEqual([]);
    expect(allOutSnap.currentBowler).toBeNull();
    expect(allOutSnap.partnership).toBeNull();
    expect(allOutSnap.delivery.bowlerName).toBe('B1');
  });
});
