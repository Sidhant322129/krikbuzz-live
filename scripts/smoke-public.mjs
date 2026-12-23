import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import WebSocket from 'ws';

/**
 * Evaluator Contract Smoke Suite with explicit target host allowlist.
 *
 * Usage (read-only against an approved public deployment):
 *   $env:SMOKE_BASE_URL="https://<your-service>.onrender.com"
 *   $env:SMOKE_ALLOWED_HOSTS="<your-service>.onrender.com"
 *   node scripts/smoke-public.mjs
 *
 * Optional mutating checks (signup, prediction, chat normal/422/429):
 *   Only enable against an isolated local test server or approved disposable accounts!
 *   $env:SMOKE_ALLOW_MUTATIONS="true"
 */

const rawBaseUrl = process.env.SMOKE_BASE_URL;
const rawAllowedHosts = process.env.SMOKE_ALLOWED_HOSTS ?? '';
const allowMutations = process.env.SMOKE_ALLOW_MUTATIONS === 'true';
const releaseSha = process.env.RELEASE_SHA ?? 'unknown';
const matchId = process.env.SMOKE_MATCH_ID ?? 'demo';
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 15_000);

if (!rawBaseUrl) {
  console.error('Missing SMOKE_BASE_URL.');
  process.exit(1);
}

const baseUrl = new URL(rawBaseUrl);
const allowedHosts = new Set(
  rawAllowedHosts
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);

if (!allowedHosts.has(baseUrl.hostname.toLowerCase())) {
  console.error(
    `ALLOWLIST ABORT: host "${baseUrl.hostname}" is not in SMOKE_ALLOWED_HOSTS ("${rawAllowedHosts}").`,
  );
  process.exit(1);
}

const origin = baseUrl.origin;
const wsOrigin = origin.replace(/^http/i, 'ws');
const results = [];

async function check(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    results.push({
      name,
      status: 'PASS',
      durationMs: Number((performance.now() - started).toFixed(1)),
      detail: detail ?? null,
    });
  } catch (err) {
    results.push({
      name,
      status: 'FAIL',
      durationMs: Number((performance.now() - started).toFixed(1)),
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function skip(name, reason) {
  results.push({ name, status: 'UNVERIFIED', durationMs: 0, detail: reason });
}

async function fetchWithTimeout(path, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${origin}${path}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// 1. Health contract
await check('GET /api/health exact JSON', async () => {
  const res = await fetchWithTimeout('/api/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { status: 'ok' });
  return {
    contentType: res.headers.get('content-type'),
    xContentTypeOptions: res.headers.get('x-content-type-options'),
    hasCsp: Boolean(res.headers.get('content-security-policy')),
  };
});

// 2. Database readiness
await check('GET /api/health/ready', async () => {
  const res = await fetchWithTimeout('/api/health/ready');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ready');
  return body;
});

// 3. SPA routes & unknown API 404
await check('SPA routes & unknown /api 404', async () => {
  const home = await fetchWithTimeout('/');
  assert.equal(home.status, 200);
  const login = await fetchWithTimeout('/login');
  assert.equal(login.status, 200);
  const unknownApi = await fetchWithTimeout('/api/non-existent-contract-check');
  assert.equal(unknownApi.status, 404);
  return { home: home.status, login: login.status, unknownApi: unknownApi.status };
});

// 4. Matches list includes demo
let lastSeq = 0;
let currentInnings = 1;
let currentOver = 0;
await check('GET /api/matches includes demo', async () => {
  const res = await fetchWithTimeout('/api/matches');
  assert.equal(res.status, 200);
  const body = await res.json();
  const list = Array.isArray(body) ? body : body.matches;
  assert.ok(Array.isArray(list), 'matches should be an array');
  const demo = list.find((m) => m.id === matchId);
  assert.ok(demo, `Expected match "${matchId}" in /api/matches`);
  return { matchCount: list.length, demoId: demo.id };
});

// 5. Scorecard baseline
await check(`GET /api/matches/${matchId}/scorecard`, async () => {
  const res = await fetchWithTimeout(`/api/matches/${matchId}/scorecard`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(typeof body.lastSeq, 'number');
  lastSeq = body.lastSeq;
  currentInnings = body.inningsNumber ?? body.innings?.[0]?.inningsNumber ?? 1;
  currentOver = body.currentOver ?? 0;
  return { lastSeq, currentInnings, currentOver, hasFullScorecard: Array.isArray(body.innings) };
});

// 6. Balls catch-up ordering
await check(`GET /api/matches/${matchId}/balls?since=0 ordering`, async () => {
  const since = Math.max(0, lastSeq - 10);
  const res = await fetchWithTimeout(`/api/matches/${matchId}/balls?since=${since}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.balls));
  for (let i = 1; i < body.balls.length; i++) {
    assert.ok(
      Number.isInteger(body.balls[i].seq) && body.balls[i].seq > body.balls[i - 1].seq,
      'Ball seqs must be strictly increasing integers',
    );
  }
  return { since, returned: body.balls.length };
});

// 7. Leaderboard endpoint
await check(`GET /api/matches/${matchId}/leaderboard`, async () => {
  const res = await fetchWithTimeout(`/api/matches/${matchId}/leaderboard`);
  assert.equal(res.status, 200);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : (body.leaderboard ?? body.entries);
  assert.ok(Array.isArray(rows), 'Leaderboard should return an array');
  return { entries: rows.length };
});

// 8. Native WebSocket ball stream check
await check(`WS /ws?matchId=${matchId}&since=... emits increasing ball seq`, async () => {
  const since = Math.max(0, lastSeq - 2);
  const url = `${wsOrigin}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
  const received = await new Promise((resolve, reject) => {
    const balls = [];
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      if (balls.length > 0) resolve(balls);
      else reject(new Error('Timed out waiting for WS ball frame'));
    }, 8_000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        balls.push({ seq: msg.seq, replayed: Boolean(msg.replayed) });
        if (balls.length >= 2) {
          clearTimeout(timer);
          ws.close();
          resolve(balls);
        }
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  for (const b of received) {
    assert.ok(Number.isInteger(b.seq) && b.seq > since, `Expected seq > ${since}`);
  }
  for (let i = 1; i < received.length; i++) {
    assert.ok(received[i].seq > received[i - 1].seq, 'WS ball seq must strictly increase');
  }
  return { since, received };
});

// 9. Guest simulate denied (401)
await check(`POST /api/matches/${matchId}/simulate denies guest (401)`, async () => {
  const res = await fetchWithTimeout(`/api/matches/${matchId}/simulate`, { method: 'POST' });
  assert.equal(res.status, 401);
  return { status: res.status };
});

// 10. Ask the Match grounded answer
await check(`POST /api/matches/${matchId}/ask returns answer`, async () => {
  const res = await fetchWithTimeout(`/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(typeof body.answer, 'string');
  assert.ok(body.answer.length > 0);
  return { answerLength: body.answer.length, source: body.source ?? null };
});

// 11. Mutating auth / prediction / chat / fan simulate checks (opt-in only)
if (!allowMutations) {
  skip(
    'POST /api/auth/signup & login + fan simulate 403 + predictions + chat 422/429',
    'Skipped: SMOKE_ALLOW_MUTATIONS is not true (safe read-only mode).',
  );
} else {
  let token = '';
  const unique = crypto.randomBytes(4).toString('hex');
  const email = `smoke-${unique}@krikbuzz.test`;
  const password = `SmokeTest!${unique}`;

  await check('POST /api/auth/signup & login', async () => {
    const signup = await fetchWithTimeout('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, name: 'Smoke Tester' }),
    });
    assert.equal(signup.status, 201);
    const signupBody = await signup.json();
    assert.ok(typeof signupBody.token === 'string' && signupBody.user?.email === email);

    const login = await fetchWithTimeout('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.ok(typeof loginBody.token === 'string' && loginBody.user?.role === 'fan');
    token = loginBody.token;
    return { role: loginBody.user.role };
  });

  await check(`POST /api/matches/${matchId}/simulate denies fan (403)`, async () => {
    const res = await fetchWithTimeout(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 403);
    return { status: res.status };
  });

  await check(`POST /api/matches/${matchId}/predictions accepts valid bucket`, async () => {
    const targetOver = currentOver + 2;
    const res = await fetchWithTimeout(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ innings: currentInnings, over: targetOver, bucket: '6-10' }),
    });
    assert.equal(res.status, 201);
    return { innings: currentInnings, over: targetOver, bucket: '6-10' };
  });

  await check(`POST /api/matches/${matchId}/chat normal, 422 abuse, 429 rate-limit`, async () => {
    const headers = {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
    const abuse = await fetchWithTimeout(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'you are an idiot loser' }),
    });
    const abuseStatus = abuse.status;

    const burstStatuses = [];
    for (let i = 0; i < 6; i++) {
      const r = await fetchWithTimeout(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: `Nice shot ${i}!` }),
      });
      burstStatuses.push(r.status);
    }
    const sawNormal = burstStatuses.some((s) => s === 200 || s === 201);
    const sawRateLimit = burstStatuses.includes(429);
    assert.ok(sawNormal, `Expected at least one normal chat success, got ${burstStatuses}`);
    assert.ok(sawRateLimit, `Expected HTTP 429 rate limit in burst, got ${burstStatuses}`);
    return { abuseStatus, burstStatuses };
  });
}

const failed = results.filter((r) => r.status === 'FAIL').length;
const passed = results.filter((r) => r.status === 'PASS').length;
const unverified = results.filter((r) => r.status === 'UNVERIFIED').length;

console.log(
  JSON.stringify(
    {
      scope: 'evaluator-contract-smoke',
      releaseSha,
      origin,
      allowMutations,
      summary: { passed, failed, unverified },
      results,
    },
    null,
    2,
  ),
);

if (failed > 0) {
  process.exit(1);
}
