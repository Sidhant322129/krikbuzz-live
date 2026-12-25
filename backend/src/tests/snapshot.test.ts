import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { SnapshotDomainError } from '../repositories/snapshot.repository.js';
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
});
