import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { authResponseSchema, publicUserSchema } from '@krikbuzz/shared';
import { createApp } from '../app.js';
import { authorize } from '../middleware/authorize.js';
import type { UserRecord, UserRepository } from '../repositories/user.repository.js';
import { createLogger } from '../utils/logger.js';
import { signAccessToken, type TokenConfig } from '../utils/token.js';

const silentLogger = createLogger('silent');
const TEST_TOKEN_CONFIG: TokenConfig = {
  secret: 'unit-test-jwt-secret-must-be-at-least-32-chars-long',
  expiresIn: '1h',
  issuer: 'krikbuzz-live',
  audience: 'krikbuzz-live-api',
};

function createInMemoryUserRepo() {
  const byId = new Map<string, UserRecord>();
  const byEmailLower = new Map<string, string>();

  const repo: UserRepository = {
    async createFan({ name, email, passwordHash }) {
      const key = email.trim().toLowerCase();
      if (byEmailLower.has(key)) {
        const err = new Error('duplicate key value violates unique constraint') as Error & {
          code: string;
        };
        err.code = '23505';
        throw err;
      }
      const record: UserRecord = {
        id: randomUUID(),
        name,
        email: key,
        role: 'fan',
        passwordHash,
      };
      byId.set(record.id, record);
      byEmailLower.set(key, record.id);
      return record;
    },
    async findByEmail(email) {
      const id = byEmailLower.get(email.trim().toLowerCase());
      return id ? (byId.get(id) ?? null) : null;
    },
    async findById(id) {
      return byId.get(id) ?? null;
    },
  };

  function seedAdmin(email: string, name: string, passwordHash = 'unused'): UserRecord {
    const key = email.trim().toLowerCase();
    const record: UserRecord = { id: randomUUID(), email: key, name, role: 'admin', passwordHash };
    byId.set(record.id, record);
    byEmailLower.set(key, record.id);
    return record;
  }

  function remove(id: string) {
    const rec = byId.get(id);
    if (!rec) return;
    byId.delete(id);
    byEmailLower.delete(rec.email);
  }

  return { repo, byId, seedAdmin, remove };
}

function buildTestApp(options?: { maxRate?: number; repo?: UserRepository | null }) {
  const mem = createInMemoryUserRepo();
  const userRepository = options && 'repo' in options ? options.repo : mem.repo;
  const app = createApp({
    nodeEnv: 'test',
    logger: silentLogger,
    userRepository,
    tokenConfig: TEST_TOKEN_CONFIG,
    bcryptSaltRounds: 4, // Fast for unit tests only; production uses 10+.
    authRateLimit: { windowMs: 60_000, max: options?.maxRate ?? 100 },
    registerTestRoutes: (instance, { authenticate }) => {
      instance.get('/api/test/admin-only', authenticate, authorize('admin'), (req, res) => {
        res.status(200).json({ ok: true, role: req.user?.role });
      });
    },
  });
  return { app, mem };
}

describe('Phase 2.2 Authentication & RBAC', () => {
  it('signs up a fan, hashes password, excludes hash, and logs in', async () => {
    const { app, mem } = buildTestApp();

    const signup = await request(app).post('/api/auth/signup').send({
      email: '  Fan@Example.com ',
      password: 'ExamplePassword123!',
      name: 'Demo Fan',
    });

    expect(signup.status).toBe(201);
    expect(authResponseSchema.safeParse(signup.body).success).toBe(true);
    expect(signup.body.user.email).toBe('fan@example.com');
    expect(signup.body.user.role).toBe('fan');
    expect(signup.body.user.passwordHash).toBeUndefined();
    expect(signup.body.user.password_hash).toBeUndefined();

    const stored = mem.byId.get(signup.body.user.id);
    expect(stored).toBeDefined();
    expect(stored?.passwordHash).not.toBe('ExamplePassword123!');
    expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);

    const login = await request(app).post('/api/auth/login').send({
      email: 'FAN@example.com',
      password: 'ExamplePassword123!',
    });

    expect(login.status).toBe(200);
    expect(authResponseSchema.safeParse(login.body).success).toBe(true);
    expect(login.body.user.id).toBe(signup.body.user.id);
  });

  it('rejects invalid email, missing fields, weak password, and >72-byte password', async () => {
    const { app } = buildTestApp();

    const invalidEmail = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'not-an-email', password: 'ExamplePassword123!', name: 'Test' });
    expect(invalidEmail.status).toBe(400);

    const missingFields = await request(app).post('/api/auth/signup').send({});
    expect(missingFields.status).toBe(400);

    const weakPassword = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'a@example.com', password: 'short', name: 'Test' });
    expect(weakPassword.status).toBe(400);

    const oversizedPassword = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'a@example.com', password: 'x'.repeat(73), name: 'Test' });
    expect(oversizedPassword.status).toBe(400);
  });

  it('rejects role escalation on public signup', async () => {
    const { app } = buildTestApp();
    const res = await request(app).post('/api/auth/signup').send({
      email: 'hacker@example.com',
      password: 'ExamplePassword123!',
      name: 'Attempted Admin',
      role: 'admin',
    });
    expect(res.status).toBe(400);
  });

  it('handles duplicate, case-insensitive duplicate, and concurrent signup with HTTP 409', async () => {
    const { app } = buildTestApp();

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/auth/signup')
        .send({ email: 'dup@example.com', password: 'ExamplePassword123!', name: 'Fan 1' }),
      request(app)
        .post('/api/auth/signup')
        .send({ email: 'DUP@Example.com', password: 'ExamplePassword123!', name: 'Fan 2' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const third = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'dup@example.com', password: 'ExamplePassword123!', name: 'Fan 3' });
    expect(third.status).toBe(409);
  });

  it('returns generic HTTP 401 for wrong password or unknown email', async () => {
    const { app } = buildTestApp();
    await request(app)
      .post('/api/auth/signup')
      .send({ email: 'real@example.com', password: 'CorrectPassword123!', name: 'Real Fan' });

    const wrongPass = await request(app)
      .post('/api/auth/login')
      .send({ email: 'real@example.com', password: 'WrongPassword123!' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'WrongPassword123!' });

    expect(wrongPass.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrongPass.body.error).toBe(unknown.body.error);
  });

  it('validates JWT claims (valid, missing, malformed, expired, bad issuer, bad audience)', async () => {
    const { app, mem } = buildTestApp();
    const signup = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'jwt@example.com', password: 'ExamplePassword123!', name: 'JWT Fan' });
    const token: string = signup.body.token;
    const userId: string = signup.body.user.id;

    // Valid token -> GET /api/auth/me
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(publicUserSchema.safeParse(me.body.user).success).toBe(true);

    // Missing header
    expect((await request(app).get('/api/auth/me')).status).toBe(401);

    // Malformed
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', 'Bearer not.a.jwt')).status,
    ).toBe(401);

    // Expired
    const expired = signAccessToken(
      { sub: userId, role: 'fan' },
      { ...TEST_TOKEN_CONFIG, expiresIn: '-1s' },
    );
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`)).status,
    ).toBe(401);

    // Bad issuer
    const badIssuer = jwt.sign({ role: 'fan' }, TEST_TOKEN_CONFIG.secret, {
      algorithm: 'HS256',
      subject: userId,
      issuer: 'wrong-issuer',
      audience: TEST_TOKEN_CONFIG.audience,
      expiresIn: '1h',
    });
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${badIssuer}`)).status,
    ).toBe(401);

    // Bad audience
    const badAudience = jwt.sign({ role: 'fan' }, TEST_TOKEN_CONFIG.secret, {
      algorithm: 'HS256',
      subject: userId,
      issuer: TEST_TOKEN_CONFIG.issuer,
      audience: 'wrong-audience',
      expiresIn: '1h',
    });
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${badAudience}`)).status,
    ).toBe(401);

    // Deleted account
    mem.remove(userId);
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
  });

  it('enforces server-side RBAC (fan -> 403, admin -> 200)', async () => {
    const { app, mem } = buildTestApp();
    const fanSignup = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'fanrbac@example.com', password: 'ExamplePassword123!', name: 'Fan' });

    const fanRes = await request(app)
      .get('/api/test/admin-only')
      .set('Authorization', `Bearer ${fanSignup.body.token}`);
    expect(fanRes.status).toBe(403);

    const admin = mem.seedAdmin('admin@example.com', 'Admin User');
    const adminToken = signAccessToken({ sub: admin.id, role: 'admin' }, TEST_TOKEN_CONFIG);
    const adminRes = await request(app)
      .get('/api/test/admin-only')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ ok: true, role: 'admin' });
  });

  it('enforces auth rate limiting with HTTP 429', async () => {
    const { app } = buildTestApp({ maxRate: 2 });
    const r1 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@example.com', password: 'password123' });
    const r2 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@example.com', password: 'password123' });
    const r3 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@example.com', password: 'password123' });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
  });

  it('returns 503 when database repository is unavailable while keeping /api/health ok', async () => {
    const { app } = buildTestApp({ repo: null });

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@example.com', password: 'password123' });
    expect(login.status).toBe(503);
  });
});
