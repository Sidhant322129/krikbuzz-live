import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type {
  LeaderboardResponse,
  MyPredictionsResponse,
  PredictionRecord,
} from '@krikbuzz/shared';
import { createApp } from '../app.js';
import {
  PredictionDomainError,
  type PredictionRepository,
} from '../repositories/prediction.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import { signAccessToken } from '../utils/token.js';

const TOKEN_CONFIG = {
  secret: 'test-jwt-secret-that-is-at-least-32-chars-long',
  expiresIn: '1h',
  issuer: 'krikbuzz-live',
  audience: 'krikbuzz-live-api',
};

const FAN_USER = {
  id: '00000000-0000-0000-0000-000000000101',
  name: 'Demo Fan',
  email: 'fan@example.com',
  role: 'fan' as const,
  passwordHash: '$2a$10$hash',
  createdAt: new Date().toISOString(),
};

function makeFakeUserRepo(): UserRepository {
  return {
    createUser: vi.fn(),
    findByEmail: vi.fn(async () => null),
    findById: vi.fn(async (id: string) => (id === FAN_USER.id ? FAN_USER : null)),
  };
}

function makeSamplePrediction(overrides: Partial<PredictionRecord> = {}): PredictionRecord {
  return {
    id: '00000000-0000-0000-0000-000000000201',
    matchId: 'demo',
    matchCycleId: '00000000-0000-0000-0000-000000000301',
    inningsNumber: 1,
    overNumber: 2,
    bucket: '6-10',
    status: 'pending',
    actualRuns: null,
    awardedPoints: null,
    settledAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeFakePredictionRepo(
  overrides: Partial<PredictionRepository> = {},
): PredictionRepository {
  return {
    createPrediction: vi.fn(async () => makeSamplePrediction()),
    getLeaderboard: vi.fn(async (): Promise<LeaderboardResponse> => ({
      matchId: 'demo',
      cycleId: '00000000-0000-0000-0000-000000000301',
      cycleNumber: 1,
      leaderboard: [
        {
          rank: 1,
          userId: FAN_USER.id,
          displayName: FAN_USER.name,
          totalPoints: 23,
          settledPredictions: 3,
          exactPredictions: 2,
          adjacentPredictions: 1,
          accuracyPercentage: 66.7,
          currentStreak: 2,
          bestStreak: 2,
        },
      ],
      updatedAt: new Date().toISOString(),
    })),
    getMyPredictions: vi.fn(async (): Promise<MyPredictionsResponse> => ({
      matchId: 'demo',
      cycleId: '00000000-0000-0000-0000-000000000301',
      cycleNumber: 1,
      activeOver: {
        inningsNumber: 1,
        overNumber: 2,
        locked: false,
        eligibleOverNumber: 2,
      },
      activePrediction: null,
      lockedDistribution: null,
      stats: {
        totalPredictions: 3,
        settledPredictions: 3,
        exactPredictions: 2,
        adjacentPredictions: 1,
        totalPoints: 23,
        accuracyPercentage: 66.7,
        currentStreak: 2,
        bestStreak: 2,
      },
      history: [makeSamplePrediction()],
    })),
    ...overrides,
  };
}

describe('Prediction & Leaderboard REST API (M4)', () => {
  const fanToken = signAccessToken({ sub: FAN_USER.id, role: FAN_USER.role }, TOKEN_CONFIG);

  it('rejects unauthenticated prediction submissions with 401', async () => {
    const app = createApp({
      nodeEnv: 'test',
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeFakeUserRepo(),
      predictionRepository: makeFakePredictionRepo(),
    });

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 2, bucket: '6-10' });

    expect(res.status).toBe(401);
  });

  it('creates a valid prediction with 201 and derives user from JWT', async () => {
    const createPrediction = vi.fn(async () => makeSamplePrediction({ bucket: '11+' }));
    const app = createApp({
      nodeEnv: 'test',
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeFakeUserRepo(),
      predictionRepository: makeFakePredictionRepo({ createPrediction }),
    });

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '11+' });

    expect(res.status).toBe(201);
    expect(res.body.prediction.bucket).toBe('11+');
    expect(createPrediction).toHaveBeenCalledWith(FAN_USER.id, 'demo', {
      innings: 1,
      over: 2,
      bucket: '11+',
    });
  });

  it('rejects invalid bucket and client-submitted points with 400', async () => {
    const app = createApp({
      nodeEnv: 'test',
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeFakeUserRepo(),
      predictionRepository: makeFakePredictionRepo(),
    });

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '12+' });
    expect(badBucket.status).toBe(400);

    const extraField = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '0-5', awardedPoints: 10 });
    expect(extraField.status).toBe(400);
  });

  it('maps duplicate and locked predictions to 409 and unknown matches to 404', async () => {
    const app = createApp({
      nodeEnv: 'test',
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeFakeUserRepo(),
      predictionRepository: makeFakePredictionRepo({
        createPrediction: vi.fn(async (_uid, matchId) => {
          if (matchId === 'missing') {
            throw new PredictionDomainError(404, 'Match not found', 'MATCH_NOT_FOUND');
          }
          throw new PredictionDomainError(409, 'Over already started', 'OVER_LOCKED');
        }),
      }),
    });

    const locked = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(locked.status).toBe(409);

    const missing = await request(app)
      .post('/api/matches/missing/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(missing.status).toBe(404);
  });

  it('returns public leaderboard without exposing email or password hash', async () => {
    const app = createApp({
      nodeEnv: 'test',
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeFakeUserRepo(),
      predictionRepository: makeFakePredictionRepo(),
    });

    const res = await request(app).get('/api/matches/demo/leaderboard');
    expect(res.status).toBe(200);
    expect(res.body.leaderboard).toHaveLength(1);
    const entry = res.body.leaderboard[0];
    expect(entry.rank).toBe(1);
    expect(entry.displayName).toBe('Demo Fan');
    expect(entry.totalPoints).toBe(23);
    expect(entry).not.toHaveProperty('email');
    expect(entry).not.toHaveProperty('passwordHash');
    expect(entry).not.toHaveProperty('password_hash');
  });

  it('returns authenticated prediction history and stats at /predictions/me', async () => {
    const app = createApp({
      nodeEnv: 'test',
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeFakeUserRepo(),
      predictionRepository: makeFakePredictionRepo(),
    });

    const unauth = await request(app).get('/api/matches/demo/predictions/me');
    expect(unauth.status).toBe(401);

    const auth = await request(app)
      .get('/api/matches/demo/predictions/me')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(auth.status).toBe(200);
    expect(auth.body.stats.exactPredictions).toBe(2);
    expect(auth.body.history).toHaveLength(1);
  });

  it('broadcasts non-ball prediction/leaderboard events without advancing lastSentSeq', async () => {
    const { ConnectionRegistry } = await import('../realtime/connection-registry.js');
    const { MatchBroadcaster } = await import('../realtime/match-broadcaster.js');
    const { RealtimeMetrics } = await import('../realtime/realtime-metrics.js');

    const sent: string[] = [];
    const fakeSocket = {
      readyState: 1, // OPEN
      OPEN: 1,
      bufferedAmount: 0,
      send: (data: string) => sent.push(data),
      close: () => undefined,
      terminate: () => undefined,
    };

    const registry = new ConnectionRegistry();
    const metrics = new RealtimeMetrics();
    const broadcaster = new MatchBroadcaster(registry, metrics);
    const conn = registry.register('demo', fakeSocket as never, 42);
    conn.syncState = 'live';
    conn.lastSentSeq = 42;

    broadcaster.broadcastMatchEvent({
      type: 'prediction_locked',
      matchId: 'demo',
      cycleId: 'c1',
      inningsNumber: 1,
      overNumber: 2,
      lockedCount: 5,
      distribution: {
        inningsNumber: 1,
        overNumber: 2,
        total: 5,
        counts: { '0-5': 1, '6-10': 3, '11+': 1 },
        percentages: { '0-5': 20, '6-10': 60, '11+': 20 },
      },
      lockedAt: new Date().toISOString(),
    });

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!).type).toBe('prediction_locked');
    expect(conn.lastSentSeq).toBe(42);
  });
});
