import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { PublicChatMessage } from '@krikbuzz/shared';
import { createApp } from '../app.js';
import { createSlidingWindowRateLimiter } from '../middleware/chat-rate-limit.js';
import type { ChatRepository } from '../repositories/chat.repository.js';
import type { MatchRepository } from '../repositories/match.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import { AiServiceError } from '../services/ai/ai.errors.js';
import { AiCircuitBreaker, type AiProvider } from '../services/ai/ai.provider.js';
import {
  createModerationService,
  runLocalModerationChecks,
} from '../services/ai/moderation.service.js';
import { createLogger } from '../utils/logger.js';
import { signAccessToken } from '../utils/token.js';

const TOKEN_CONFIG = {
  secret: 'test-jwt-secret-that-is-at-least-32-chars-long',
  expiresIn: '1h',
  issuer: 'krikbuzz-live',
  audience: 'krikbuzz-live-api',
};

const FAN_USER = {
  id: '00000000-0000-0000-0000-000000000501',
  name: 'Cricket Fan',
  email: 'cricketfan@example.com',
  role: 'fan' as const,
  passwordHash: '$2a$10$hash',
  createdAt: new Date().toISOString(),
};

function makeMatchRepo(): MatchRepository {
  return {
    listMatches: vi.fn(async () => []),
    getMatchById: vi.fn(async (id: string) =>
      id === 'demo'
        ? {
            id: 'demo',
            title: 'IND vs AUS',
            status: 'live' as const,
            isDemo: true,
            oversPerInnings: 20,
            lastSeq: 12,
            currentCycleId: 'c1',
            cycleNumber: 1,
            inningsNumber: 1,
            totalRuns: 24,
            wickets: 1,
            legalBalls: 12,
            overs: '2.0',
            runRate: 12,
          }
        : null,
    ),
    getLastSeq: vi.fn(async () => 12),
    getBallsSince: vi.fn(async () => []),
    getBallsRange: vi.fn(async () => []),
    persistBallAtomically: vi.fn(),
  };
}

function makeUserRepo(): UserRepository {
  return {
    createUser: vi.fn(),
    findByEmail: vi.fn(async () => null),
    findById: vi.fn(async (id: string) => (id === FAN_USER.id ? FAN_USER : null)),
  };
}

function makeChatRepo(store: PublicChatMessage[] = []): ChatRepository {
  return {
    insertApprovedMessage: vi.fn(async ({ matchId, userId, text }) => {
      const msg: PublicChatMessage = {
        id: `00000000-0000-0000-0000-00000000090${store.length + 1}`,
        matchId,
        userId,
        displayName: FAN_USER.name,
        text,
        createdAt: new Date().toISOString(),
      };
      store.push(msg);
      return msg;
    }),
    listApprovedMessages: vi.fn(async ({ matchId }) => ({
      matchId,
      messages: [...store].reverse(),
      nextCursor: null,
    })),
  };
}

function makeAllowingAiProvider(): AiProvider {
  return {
    name: 'mock-gemini',
    model: 'gemini-test-model',
    isConfigured: true,
    generateStructuredJson: vi.fn(async () => ({
      rawText: JSON.stringify({ allowed: true, category: 'approved', reasonCode: 'safe_chat' }),
      model: 'gemini-test-model',
      latencyMs: 5,
    })),
  };
}

describe('Sliding-window chat rate limiter', () => {
  it('allows exactly 5 messages in 10s, rejects 6th with retryAfterSeconds, and resets after expiry', () => {
    const limiter = createSlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 });
    for (let i = 0; i < 5; i++) {
      expect(limiter.consume('u1', 1000 + i * 100).allowed).toBe(true);
    }
    const sixth = limiter.consume('u1', 2000);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // After 10s rolling window expires, requests are accepted again
    expect(limiter.consume('u1', 11_001).allowed).toBe(true);
  });
});

describe('Local moderation checks (English, Hindi, Hinglish)', () => {
  it('blocks abuse, threats, spam, and excessive repetition while allowing cricket terminology', () => {
    expect(runLocalModerationChecks('What a brilliant six over cover!')).toBeNull();
    expect(runLocalModerationChecks('Bumrah bowled a killer yorker!')).toBeNull();
    expect(runLocalModerationChecks('Kya shaandar chauka mara Virat ne!')).toBeNull();
    expect(runLocalModerationChecks('Umpire made a terrible decision, bad call')).toBeNull();

    expect(runLocalModerationChecks('aaaaaaaaaaaa')).not.toBeNull();
    expect(runLocalModerationChecks('I will kill you after the match')?.category).toBe('threat');
    expect(
      runLocalModerationChecks('you are a f*u*c*k*i*n*g idiot'.replace(/\*/g, ''))?.category,
    ).toBe('abuse');
    expect(runLocalModerationChecks('free crypto double your money')?.category).toBe('spam');
  });
});

describe('Fan Chat REST API & AI Moderation (M5)', () => {
  const token = signAccessToken({ sub: FAN_USER.id, role: FAN_USER.role }, TOKEN_CONFIG);
  const logger = createLogger('silent');

  it('rejects unauthenticated, invalid/empty, oversized, extra-field, and unknown-match requests', async () => {
    const app = createApp({
      nodeEnv: 'test',
      logger,
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeUserRepo(),
      matchRepository: makeMatchRepo(),
      chatRepository: makeChatRepo(),
      moderationService: createModerationService({ provider: makeAllowingAiProvider(), logger }),
    });

    expect((await request(app).post('/api/matches/demo/chat').send({ text: 'Hi' })).status).toBe(
      401,
    );
    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: '   ' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: 'x'.repeat(501) })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: 'hello', displayName: 'Spoofed' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/matches/missing/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: 'hello' })
      ).status,
    ).toBe(404);
  });

  it('accepts approved message, persists it, broadcasts chat_message, and exposes public GET history without email', async () => {
    const store: PublicChatMessage[] = [];
    const onChatBroadcast = vi.fn();
    const app = createApp({
      nodeEnv: 'test',
      logger,
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeUserRepo(),
      matchRepository: makeMatchRepo(),
      chatRepository: makeChatRepo(store),
      moderationService: createModerationService({ provider: makeAllowingAiProvider(), logger }),
      onChatBroadcast,
    });

    const postRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'What a brilliant six!' });

    expect(postRes.status).toBe(201);
    expect(postRes.body.moderationSource).toBe('ai');
    expect(postRes.body.message.text).toBe('What a brilliant six!');
    expect(onChatBroadcast).toHaveBeenCalledTimes(1);

    const getRes = await request(app).get('/api/matches/demo/chat');
    expect(getRes.status).toBe(200);
    expect(getRes.body.messages).toHaveLength(1);
    expect(getRes.body.messages[0]).not.toHaveProperty('email');
  });

  it('enforces 5/10s rate limit across concurrent requests and returns Retry-After on 429', async () => {
    const app = createApp({
      nodeEnv: 'test',
      logger,
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeUserRepo(),
      matchRepository: makeMatchRepo(),
      chatRepository: makeChatRepo(),
      moderationService: createModerationService({ provider: makeAllowingAiProvider(), logger }),
      chatRateLimiter: createSlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 }),
    });

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: `Go team ${i}!` }),
      ),
    );
    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
    const rejected = responses.find((r) => r.status === 429);
    expect(Number(rejected?.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('blocks abusive content with 422 without persisting or broadcasting', async () => {
    const store: PublicChatMessage[] = [];
    const onChatBroadcast = vi.fn();
    const app = createApp({
      nodeEnv: 'test',
      logger,
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeUserRepo(),
      matchRepository: makeMatchRepo(),
      chatRepository: makeChatRepo(store),
      moderationService: createModerationService({ provider: makeAllowingAiProvider(), logger }),
      onChatBroadcast,
    });

    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'I will kill you!' });

    expect(res.status).toBe(422);
    expect(res.body.moderationSource).toBe('local_rule');
    expect(store).toHaveLength(0);
    expect(onChatBroadcast).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when Gemini times out, returns malformed JSON, or hits 429 quota', async () => {
    const malformedProvider: AiProvider = {
      name: 'mock-gemini',
      model: 'gemini-test-model',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => ({
        rawText: 'not valid json {',
        model: 'gemini-test-model',
        latencyMs: 5,
      })),
    };
    const rateLimitedProvider: AiProvider = {
      name: 'mock-gemini',
      model: 'gemini-test-model',
      isConfigured: true,
      generateStructuredJson: vi.fn(async () => {
        throw new AiServiceError('AI_RATE_LIMITED', '429 quota', true, 2000);
      }),
    };

    const appMalformed = createApp({
      nodeEnv: 'test',
      logger,
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeUserRepo(),
      matchRepository: makeMatchRepo(),
      chatRepository: makeChatRepo(),
      moderationService: createModerationService({
        provider: malformedProvider,
        logger,
        maxRetries: 0,
      }),
    });
    expect(
      (
        await request(appMalformed)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: 'Nice shot' })
      ).status,
    ).toBe(503);

    const breaker = new AiCircuitBreaker({ failureThreshold: 1, cooldownMs: 60_000 });
    const app429 = createApp({
      nodeEnv: 'test',
      logger,
      tokenConfig: TOKEN_CONFIG,
      userRepository: makeUserRepo(),
      matchRepository: makeMatchRepo(),
      chatRepository: makeChatRepo(),
      moderationService: createModerationService({
        provider: rateLimitedProvider,
        logger,
        maxRetries: 0,
        circuitBreaker: breaker,
      }),
    });
    const res429 = await request(app429)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Nice shot' });
    expect(res429.status).toBe(503);
    expect(breaker.isOpen()).toBe(true);
  });

  it('broadcasts chat_message without advancing conn.lastSentSeq', async () => {
    const { ConnectionRegistry } = await import('../realtime/connection-registry.js');
    const { MatchBroadcaster } = await import('../realtime/match-broadcaster.js');
    const { RealtimeMetrics } = await import('../realtime/realtime-metrics.js');

    const sent: string[] = [];
    const fakeSocket = {
      readyState: 1,
      OPEN: 1,
      bufferedAmount: 0,
      send: (d: string) => sent.push(d),
      close: () => undefined,
      terminate: () => undefined,
    };

    const registry = new ConnectionRegistry();
    const broadcaster = new MatchBroadcaster(registry, new RealtimeMetrics());
    const conn = registry.register('demo', fakeSocket as never, 99);
    conn.syncState = 'live';
    conn.lastSentSeq = 99;

    broadcaster.broadcastMatchEvent({
      type: 'chat_message',
      matchId: 'demo',
      message: {
        id: 'm1',
        matchId: 'demo',
        userId: FAN_USER.id,
        displayName: FAN_USER.name,
        text: 'Hello',
        createdAt: new Date().toISOString(),
      },
    });

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!).type).toBe('chat_message');
    expect(conn.lastSentSeq).toBe(99);
  });
});
