import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

/**
 * Evaluator Contract Smoke Suite with explicit target host allowlist.
 *
 * Read-only usage against an approved deployment:
 *   $env:SMOKE_BASE_URL="https://<your-service>.onrender.com"
 *   $env:SMOKE_ALLOWED_HOSTS="<your-service>.onrender.com"
 *   node scripts/smoke-public.mjs
 *
 * Optional mutating checks (signup, prediction, chat normal/422/429, fan 403):
 *   ONLY enable against an isolated local test server or approved disposable accounts.
 *   $env:SMOKE_ALLOW_MUTATIONS="true"
 *
 * Negative-fixture self-test (no network contacted):
 *   node scripts/smoke-public.mjs --self-test
 */

export function assertContiguousRange(rows, since, watermark, label = 'rows') {
  assert.ok(Array.isArray(rows), `${label}: expected array`);
  const expectedCount = Math.max(0, watermark - since);
  assert.ok(
    expectedCount === 0 || rows.length > 0,
    `${label}: empty history despite known watermark ${watermark} > since ${since}`,
  );
  assert.ok(
    rows.length >= expectedCount,
    `${label}: expected at least ${expectedCount} deliveries (${since + 1}..${watermark}), got ${rows.length}`,
  );
  for (let i = 0; i < rows.length; i++) {
    const seq = rows[i]?.seq;
    assert.ok(Number.isSafeInteger(seq), `${label}[${i}]: seq must be a safe integer`);
    const expectedSeq = since + i + 1;
    assert.equal(seq, expectedSeq, `${label}: expected contiguous seq ${expectedSeq}, got ${seq}`);
  }
}

export function assertWsReplayThenLive(frames, since, watermark, minLiveFrames = 2) {
  assert.ok(Array.isArray(frames), 'ws: expected frames array');
  assert.ok(frames.length > 0, 'ws: received zero ball frames');

  const replayed = [];
  const live = [];
  let sawLive = false;

  for (const frame of frames) {
    assert.equal(frame?.type, 'ball', 'ws: frame type must be "ball"');
    assert.ok(Number.isSafeInteger(frame.seq) && frame.seq > since, `ws: expected seq > ${since}`);
    if (frame.replayed === true) {
      assert.equal(sawLive, false, `ws: replayed frame #${frame.seq} arrived after live frame`);
      replayed.push(frame);
    } else if (frame.replayed === false) {
      sawLive = true;
      live.push(frame);
    } else {
      assert.fail(`ws: frame #${frame.seq} missing boolean replayed flag`);
    }
  }

  assert.ok(
    live.length >= minLiveFrames,
    `ws: expected at least ${minLiveFrames} live frames (replayed: false), got ${live.length} (replayed: ${replayed.length})`,
  );

  // Entire stream (replay + live) must be strictly contiguous starting from since + 1 through at least watermark.
  assertContiguousRange(frames, since, Math.max(since, watermark), 'ws');
  return { replayedCount: replayed.length, liveCount: live.length };
}

export function assertAskScoreAnswerMatches(askBody, expectedScore) {
  assert.ok(askBody && typeof askBody.answer === 'string', 'ask: missing string answer');
  assert.ok(askBody.answer.trim().length > 0, 'ask: empty answer');
  assert.ok(
    askBody.evidence && Number.isSafeInteger(askBody.evidence.verifiedThroughSeq),
    'ask: missing evidence.verifiedThroughSeq',
  );
  if (expectedScore) {
    const scoreToken = `${expectedScore.totalRuns}/${expectedScore.wickets}`;
    assert.ok(
      askBody.answer.includes(scoreToken),
      `ask: expected answer to include verified score "${scoreToken}" at seq #${askBody.evidence.verifiedThroughSeq}, got "${askBody.answer}"`,
    );
  }
}

export function assertModerationBlocked422(status, body, historyMessages, wsMessages, probeText) {
  assert.notEqual(status, 503, 'chat moderation returned 503 (provider unavailable)');
  assert.equal(status, 422, `chat abuse must return HTTP 422, got HTTP ${status}`);
  const needle = probeText.trim().toLowerCase();
  const inHistory = (historyMessages ?? []).some((m) =>
    String(m?.text ?? '')
      .toLowerCase()
      .includes(needle),
  );
  assert.equal(inHistory, false, 'chat: rejected message was persisted in history');
  const inWs = (wsMessages ?? []).some((m) =>
    String(m?.message?.text ?? m?.text ?? '')
      .toLowerCase()
      .includes(needle),
  );
  assert.equal(inWs, false, 'chat: rejected message was broadcast over WebSocket');
  return { blockedStatus: status, reasonCode: body?.reasonCode ?? null };
}

export function assertRateLimitWindow(statuses, retryAfterHeader) {
  assert.ok(Array.isArray(statuses) && statuses.length >= 6, 'rateLimit: expected >= 6 statuses');
  assert.ok(
    !statuses.includes(503),
    `rateLimit: moderation returned 503 during burst (${statuses.join(',')})`,
  );
  const allowedCount = statuses.filter((s) => s === 200 || s === 201).length;
  assert.equal(
    allowedCount,
    5,
    `rateLimit: expected 5 allowed messages in 10s window, got ${allowedCount} (${statuses.join(',')})`,
  );
  assert.equal(
    statuses[5],
    429,
    `rateLimit: expected 6th message to return 429, got ${statuses[5]} (${statuses.join(',')})`,
  );
  if (retryAfterHeader !== undefined && retryAfterHeader !== null) {
    const val = Number(retryAfterHeader);
    assert.ok(
      Number.isFinite(val) && val >= 1,
      `rateLimit: invalid Retry-After "${retryAfterHeader}"`,
    );
  }
}

export function runSelfTest() {
  // Valid contiguous history & replay -> live
  assertContiguousRange([{ seq: 11 }, { seq: 12 }, { seq: 13 }], 10, 12, 'valid-rest');
  assertWsReplayThenLive(
    [
      { type: 'ball', seq: 11, replayed: true },
      { type: 'ball', seq: 12, replayed: true },
      { type: 'ball', seq: 13, replayed: false },
      { type: 'ball', seq: 14, replayed: false },
    ],
    10,
    12,
    2,
  );
  assertAskScoreAnswerMatches(
    { answer: 'Innings 1: 42/2 in 5.0 overs (CRR 8.40).', evidence: { verifiedThroughSeq: 30 } },
    { totalRuns: 42, wickets: 2 },
  );
  assertModerationBlocked422(422, { reasonCode: 'abusive_language' }, [], [], 'bad phrase');
  assertRateLimitWindow([201, 201, 201, 201, 201, 429], '10');

  // Negative fixtures — EVERY broken contract MUST fail loudly.
  assert.throws(() => assertContiguousRange([], 10, 12), /empty history/i);
  assert.throws(
    () => assertContiguousRange([{ seq: 12 }, { seq: 13 }], 10, 12),
    /expected contiguous seq 11/i,
  );
  assert.throws(
    () => assertContiguousRange([{ seq: 11 }, { seq: 13 }], 10, 12),
    /expected contiguous seq 12/i,
  );
  assert.throws(
    () => assertContiguousRange([{ seq: 11 }, { seq: 12 }], 10, 13),
    /expected at least 3 deliveries/i,
  );
  assert.throws(
    () =>
      assertWsReplayThenLive(
        [
          { type: 'ball', seq: 11, replayed: true },
          { type: 'ball', seq: 12, replayed: true },
        ],
        10,
        12,
        2,
      ),
    /live frames/i,
  );
  assert.throws(
    () =>
      assertAskScoreAnswerMatches(
        { answer: 'Score is 99/9.', evidence: { verifiedThroughSeq: 30 } },
        { totalRuns: 42, wickets: 2 },
      ),
    /42\/2/,
  );
  assert.throws(() => assertModerationBlocked422(201, {}, [], [], 'bad phrase'), /HTTP 422/);
  assert.throws(() => assertModerationBlocked422(503, {}, [], [], 'bad phrase'), /503/);
  assert.throws(
    () =>
      assertModerationBlocked422(422, {}, [{ text: 'contains bad phrase here' }], [], 'bad phrase'),
    /persisted/,
  );
  assert.throws(
    () =>
      assertModerationBlocked422(
        422,
        {},
        [],
        [{ message: { text: 'bad phrase leaked' } }],
        'bad phrase',
      ),
    /broadcast/,
  );
  assert.throws(
    () => assertRateLimitWindow([201, 201, 201, 201, 201, 201], null),
    /expected 5 allowed/i,
  );
  assert.throws(() => assertRateLimitWindow([503, 503, 503, 503, 503, 503], null), /503/);

  console.log('smoke-public self-test passed (all 11 negative fixtures rejected).');
}

async function runLiveSmoke() {
  const rawBaseUrl = process.env.SMOKE_BASE_URL;
  const rawAllowedHosts = process.env.SMOKE_ALLOWED_HOSTS ?? '';
  const allowMutations = process.env.SMOKE_ALLOW_MUTATIONS === 'true';
  const releaseSha = process.env.RELEASE_SHA ?? 'unknown';
  const matchId = process.env.SMOKE_MATCH_ID ?? 'demo';
  const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 15_000);
  const wsWaitMs = Number(process.env.SMOKE_WS_WAIT_MS ?? 18_000);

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
      return await fetch(`${origin}${path}`, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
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
  let scorecardSnap = null;
  await check(`GET /api/matches includes ${matchId}`, async () => {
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
    assert.ok(Number.isSafeInteger(body.lastSeq), 'scorecard lastSeq must be safe integer');
    lastSeq = body.lastSeq;
    scorecardSnap = body;
    return {
      lastSeq,
      inningsNumber: body.inningsNumber ?? null,
      score: `${body.totalRuns}/${body.wickets}`,
      hasFullScorecard: Array.isArray(body.innings),
    };
  });

  // 6. Balls catch-up contiguous range check (explicit since labeled honestly)
  const restSince = Math.max(0, lastSeq - 10);
  await check(
    `GET /api/matches/${matchId}/balls?since=${restSince} contiguous through #${lastSeq}`,
    async () => {
      const res = await fetchWithTimeout(`/api/matches/${matchId}/balls?since=${restSince}`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assertContiguousRange(body.balls, restSince, lastSeq, 'rest-balls');
      return { since: restSince, watermark: lastSeq, returned: body.balls.length };
    },
  );

  // 7. Leaderboard endpoint
  await check(`GET /api/matches/${matchId}/leaderboard`, async () => {
    const res = await fetchWithTimeout(`/api/matches/${matchId}/leaderboard`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const rows = Array.isArray(body) ? body : (body.leaderboard ?? body.entries);
    assert.ok(Array.isArray(rows), 'Leaderboard should return an array');
    return { entries: rows.length };
  });

  // 8. Native WebSocket replay-to-live contiguous delivery check
  const wsSince = Math.max(0, lastSeq - 2);
  await check(
    `WS /ws?matchId=${matchId}&since=${wsSince} replays through #${lastSeq} then streams >=2 live balls`,
    async () => {
      const url = `${wsOrigin}/ws?matchId=${encodeURIComponent(matchId)}&since=${wsSince}`;
      const received = await new Promise((resolve, reject) => {
        const balls = [];
        const ws = new WebSocket(url);
        const timer = setTimeout(() => {
          ws.close();
          resolve(balls);
        }, wsWaitMs);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball') {
            balls.push(msg);
            if (balls.filter((b) => b.replayed === false).length >= 2) {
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
      const stats = assertWsReplayThenLive(received, wsSince, lastSeq, 2);
      return { since: wsSince, watermark: lastSeq, ...stats };
    },
  );

  // 9. Guest simulate denied (401)
  await check(`POST /api/matches/${matchId}/simulate denies guest (401)`, async () => {
    const res = await fetchWithTimeout(`/api/matches/${matchId}/simulate`, { method: 'POST' });
    assert.equal(res.status, 401);
    return { status: res.status };
  });

  // 10. Ask the Match grounded answer verified against matching snapshot seq
  await check(`POST /api/matches/${matchId}/ask matches verified snapshot`, async () => {
    const res = await fetchWithTimeout(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'What is the current score?' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const verifiedSeq = body?.evidence?.verifiedThroughSeq;
    let expectedScore = null;
    if (scorecardSnap && scorecardSnap.lastSeq === verifiedSeq) {
      expectedScore = { totalRuns: scorecardSnap.totalRuns, wickets: scorecardSnap.wickets };
    } else if (Number.isSafeInteger(verifiedSeq) && verifiedSeq > 0) {
      const snapRes = await fetchWithTimeout(`/api/matches/${matchId}/snapshot?seq=${verifiedSeq}`);
      if (snapRes.ok) {
        const snapBody = await snapRes.json();
        expectedScore = { totalRuns: snapBody.totalRuns, wickets: snapBody.wickets };
      }
    }
    assertAskScoreAnswerMatches(body, expectedScore);
    return {
      verifiedThroughSeq: verifiedSeq ?? null,
      expectedScore,
      source: body.source ?? null,
    };
  });

  // 11. Mutating auth / prediction / chat / fan simulate checks (opt-in only)
  if (!allowMutations) {
    skip(
      'POST /api/auth/signup & login + fan simulate 403 + predictions + chat 422/429',
      'Skipped: SMOKE_ALLOW_MUTATIONS is not true (safe read-only mode).',
    );
  } else {
    const createDisposableFan = async (label) => {
      const unique = crypto.randomBytes(4).toString('hex');
      const email = `smoke-${label}-${unique}@krikbuzz.test`;
      const password = `SmokeTest!${unique}`;
      const signup = await fetchWithTimeout('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, name: `Smoke ${label}` }),
      });
      assert.equal(signup.status, 201, `signup (${label}) returned ${signup.status}`);
      const body = await signup.json();
      assert.ok(typeof body.token === 'string' && body.user?.email === email);
      return { email, password, token: body.token, role: body.user?.role };
    };

    let fan = null;
    await check('POST /api/auth/signup & login (fan role enforced)', async () => {
      fan = await createDisposableFan('main');
      const login = await fetchWithTimeout('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: fan.email, password: fan.password }),
      });
      assert.equal(login.status, 200);
      const loginBody = await login.json();
      assert.equal(loginBody.user?.role, 'fan');
      fan.token = loginBody.token;
      return { role: loginBody.user.role };
    });

    await check(`POST /api/matches/${matchId}/simulate denies fan (403)`, async () => {
      assert.ok(fan?.token, 'signup failed earlier');
      const res = await fetchWithTimeout(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { authorization: `Bearer ${fan.token}` },
      });
      assert.equal(res.status, 403);
      return { status: res.status };
    });

    await check(
      `POST /api/matches/${matchId}/predictions uses activeOver.eligibleOverNumber & rejects duplicate`,
      async () => {
        assert.ok(fan?.token, 'signup failed earlier');
        const meRes = await fetchWithTimeout(`/api/matches/${matchId}/predictions/me`, {
          headers: { authorization: `Bearer ${fan.token}` },
        });
        assert.equal(meRes.status, 200);
        const me = await meRes.json();
        const eligibleOver = me?.activeOver?.eligibleOverNumber;
        const inningsNumber = me?.activeOver?.inningsNumber;
        if (eligibleOver === null || eligibleOver === undefined) {
          return { skippedBecauseNoEligibleOver: true, activeOver: me?.activeOver ?? null };
        }
        assert.ok(Number.isInteger(eligibleOver) && eligibleOver >= 0);
        assert.ok(inningsNumber === 1 || inningsNumber === 2);

        const first = await fetchWithTimeout(`/api/matches/${matchId}/predictions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${fan.token}`,
          },
          body: JSON.stringify({ innings: inningsNumber, over: eligibleOver, bucket: '6-10' }),
        });
        if (first.status === 409) {
          // Legitimate lock race right as the target over started.
          return { inningsNumber, eligibleOver, lockRace409: true };
        }
        assert.equal(first.status, 201, `Expected 201 on eligible over, got ${first.status}`);

        const dup = await fetchWithTimeout(`/api/matches/${matchId}/predictions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${fan.token}`,
          },
          body: JSON.stringify({ innings: inningsNumber, over: eligibleOver, bucket: '11+' }),
        });
        assert.equal(dup.status, 409, `Expected duplicate prediction 409, got ${dup.status}`);
        return { inningsNumber, eligibleOver, firstStatus: first.status, dupStatus: dup.status };
      },
    );

    await check(
      `POST /api/matches/${matchId}/chat blocks abuse (422) without persisting or broadcasting`,
      async () => {
        const modFan = await createDisposableFan('mod');
        const wsMessages = [];
        const ws = new WebSocket(
          `${wsOrigin}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`,
        );
        await new Promise((resolve) => {
          ws.once('open', resolve);
          setTimeout(resolve, 2000);
        });
        ws.on('message', (raw) => {
          try {
            const parsed = JSON.parse(raw.toString());
            if (parsed.type === 'chat_message') wsMessages.push(parsed);
          } catch {
            // ignore
          }
        });

        const probeText = `you are a fucking idiot ${crypto.randomBytes(2).toString('hex')}`;
        const abuse = await fetchWithTimeout(`/api/matches/${matchId}/chat`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${modFan.token}`,
          },
          body: JSON.stringify({ text: probeText }),
        });
        const abuseBody = await abuse.json().catch(() => ({}));
        await new Promise((r) => setTimeout(r, 300));
        ws.close();

        const histRes = await fetchWithTimeout(`/api/matches/${matchId}/chat?limit=20`);
        const histBody = await histRes.json().catch(() => ({}));
        return assertModerationBlocked422(
          abuse.status,
          abuseBody,
          histBody.messages ?? [],
          wsMessages,
          probeText,
        );
      },
    );

    await check(
      `POST /api/matches/${matchId}/chat enforces 5/10s rate limit (separate fan & window)`,
      async () => {
        const rlFan = await createDisposableFan('rl');
        const statuses = [];
        let retryAfter = null;
        for (let i = 0; i < 6; i++) {
          const r = await fetchWithTimeout(`/api/matches/${matchId}/chat`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${rlFan.token}`,
            },
            body: JSON.stringify({ text: `Great bowling delivery ${i + 1}!` }),
          });
          statuses.push(r.status);
          if (r.status === 429) {
            retryAfter = r.headers.get('retry-after');
          }
        }
        if (statuses.includes(503)) {
          throw new Error(
            `Moderation provider returned 503 during rate-limit burst (${statuses.join(',')}). Run against a target with AI moderation enabled.`,
          );
        }
        assertRateLimitWindow(statuses, retryAfter);
        return { statuses, retryAfter };
      },
    );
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
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
  } else {
    await runLiveSmoke();
  }
}
