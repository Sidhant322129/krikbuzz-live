import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { applyDelivery, createMatchState } from '@krikbuzz/shared';
import { createApp } from '../app.js';
import type {
  MatchRepository,
  MatchSummary,
  PersistedBall,
} from '../repositories/match.repository.js';
import type { UserRecord, UserRepository } from '../repositories/user.repository.js';
import { generateSimulatedDelivery } from '../services/delivery-generator.js';
import { createLogger } from '../utils/logger.js';
import { signAccessToken, type TokenConfig } from '../utils/token.js';

const silentLogger = createLogger('silent');
const TOKEN_CONFIG: TokenConfig = {
  secret: 'matches-test-jwt-secret-must-be-at-least-32-chars',
  expiresIn: '1h',
  issuer: 'krikbuzz-live',
  audience: 'krikbuzz-live-api',
};

function createTestRepos() {
  const users = new Map<string, UserRecord>();
  const fan: UserRecord = {
    id: randomUUID(),
    email: 'fan@example.com',
    name: 'Test Fan',
    role: 'fan',
    passwordHash: 'unused',
  };
  const admin: UserRecord = {
    id: randomUUID(),
    email: 'admin@example.com',
    name: 'Test Admin',
    role: 'admin',
    passwordHash: 'unused',
  };
  users.set(fan.id, fan);
  users.set(admin.id, admin);

  const userRepository: UserRepository = {
    async createFan() {
      throw new Error('unused');
    },
    async findByEmail() {
      return null;
    },
    async findById(id) {
      return users.get(id) ?? null;
    },
  };

  const balls: PersistedBall[] = [
    {
      id: randomUUID(),
      matchId: 'demo',
      matchCycleId: randomUUID(),
      inningsId: randomUUID(),
      inningsNumber: 1,
      seq: 1,
      overNumber: 0,
      deliveryIndex: 1,
      legalBallCount: 1,
      strikerId: 'H1',
      nonStrikerId: 'H2',
      bowlerId: 'A1',
      batterRuns: 1,
      extraRuns: 0,
      extraType: 'none',
      secondaryExtraType: 'none',
      secondaryExtraRuns: 0,
      totalRuns: 1,
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      boundaryType: 'none',
      freeHitDelivery: false,
      isLegalDelivery: true,
      bowledAt: new Date().toISOString(),
    },
    {
      id: randomUUID(),
      matchId: 'demo',
      matchCycleId: randomUUID(),
      inningsId: randomUUID(),
      inningsNumber: 1,
      seq: 2,
      overNumber: 0,
      deliveryIndex: 2,
      legalBallCount: 2,
      strikerId: 'H2',
      nonStrikerId: 'H1',
      bowlerId: 'A1',
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'none',
      secondaryExtraType: 'none',
      secondaryExtraRuns: 0,
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      boundaryType: 'four',
      freeHitDelivery: false,
      isLegalDelivery: true,
      bowledAt: new Date().toISOString(),
    },
  ];

  const summary: MatchSummary = {
    id: 'demo',
    title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
    status: 'live',
    isDemo: true,
    oversPerInnings: 20,
    lastSeq: 2,
    currentCycleId: balls[0]!.matchCycleId,
    cycleNumber: 1,
    inningsNumber: 1,
    totalRuns: 5,
    wickets: 0,
    legalBalls: 2,
    overs: '0.2',
    runRate: 15,
  };

  const matchRepository: MatchRepository = {
    async listMatches() {
      return [summary];
    },
    async getMatchById(id) {
      return id === 'demo' ? summary : null;
    },
    async getBallsSince(matchId, sinceSeq) {
      return balls.filter((b) => b.matchId === matchId && b.seq > sinceSeq);
    },
    async persistBallAtomically() {
      throw new Error('unused');
    },
  };

  return { fan, admin, userRepository, matchRepository, balls };
}

describe('Phase 3.1 Match REST API & Delivery Generator', () => {
  it('serves GET /api/matches and GET /api/matches/:id/balls?since=<seq>', async () => {
    const { userRepository, matchRepository } = createTestRepos();
    const app = createApp({
      nodeEnv: 'test',
      logger: silentLogger,
      userRepository,
      matchRepository,
      tokenConfig: TOKEN_CONFIG,
    });

    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(matchesRes.body.matches).toHaveLength(1);
    expect(matchesRes.body.matches[0].id).toBe('demo');

    const allBalls = await request(app).get('/api/matches/demo/balls?since=0');
    expect(allBalls.status).toBe(200);
    expect(allBalls.body.balls.map((b: PersistedBall) => b.seq)).toEqual([1, 2]);

    const replay = await request(app).get('/api/matches/demo/balls?since=1');
    expect(replay.status).toBe(200);
    expect(replay.body.balls.map((b: PersistedBall) => b.seq)).toEqual([2]);

    const badSince = await request(app).get('/api/matches/demo/balls?since=-5');
    expect(badSince.status).toBe(400);
  });

  it('enforces admin-only access on POST /api/matches/:id/simulate', async () => {
    const { fan, admin, userRepository, matchRepository } = createTestRepos();
    const app = createApp({
      nodeEnv: 'test',
      logger: silentLogger,
      userRepository,
      matchRepository,
      tokenConfig: TOKEN_CONFIG,
      onSimulate: async (matchId) => ({ type: 'ball', seq: 3, matchId }),
    });

    expect((await request(app).post('/api/matches/demo/simulate')).status).toBe(401);

    const fanToken = signAccessToken({ sub: fan.id, role: 'fan' }, TOKEN_CONFIG);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${fanToken}`)
      ).status,
    ).toBe(403);

    const adminToken = signAccessToken({ sub: admin.id, role: 'admin' }, TOKEN_CONFIG);
    const ok = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ type: 'ball', seq: 3, matchId: 'demo' });
  });

  it('generates valid simulated deliveries through a full 2-innings match without errors', () => {
    const HOME = Array.from({ length: 11 }, (_, i) => `H${i + 1}`);
    const AWAY = Array.from({ length: 11 }, (_, i) => `A${i + 1}`);
    let state = createMatchState({
      matchId: 'demo',
      homeTeamId: 'HOME',
      awayTeamId: 'AWAY',
      homePlayerIds: HOME,
      awayPlayerIds: AWAY,
      oversPerInnings: 20,
    });

    // Deterministic LCG PRNG for reproducible test
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };

    let seq = 1;
    while (state.phase !== 'completed' && seq <= 400) {
      const delivery = generateSimulatedDelivery(state, rng);
      state = applyDelivery(state, { ...delivery, seq }).state;
      seq += 1;
    }

    expect(state.phase).toBe('completed');
    expect(state.result).not.toBeNull();
  });
});
