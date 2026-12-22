import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { calculatePredictionPoints, getRunsBucket } from '../shared/dist/index.js';
import { createApp } from '../backend/dist/app.js';
import { withTransaction } from '../backend/dist/db/transaction.js';
import {
  lockOverPredictionsInTx,
  queryLeaderboardForCycle,
  settleOverPredictionsInTx,
} from '../backend/dist/repositories/prediction.repository.js';
import { createDemoSimulatorRunner } from '../backend/dist/services/demo-simulator-runner.js';
import { createModerationService } from '../backend/dist/services/ai/moderation.service.js';
import { createLogger } from '../backend/dist/utils/logger.js';

const { Pool } = pg;

function assertSafeTestDatabaseUrl(rawUrl) {
  if (!rawUrl) {
    throw new Error('TEST_DATABASE_URL is required (refusing to fall back to backend/.env).');
  }
  const parsed = new URL(rawUrl);
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1']);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!allowedHosts.has(parsed.hostname) || dbName !== 'krikbuzz_test') {
    throw new Error(
      `SAFETY GUARD ABORT: Refusing to run integration tests against host="${parsed.hostname}" db="${dbName}". Must be loopback and "krikbuzz_test".`,
    );
  }
  return rawUrl;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function run() {
  const dbUrl = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const testJwtSecret = crypto.randomBytes(32).toString('hex');

  const safeChildEnv = {
    ...process.env,
    DATABASE_URL: dbUrl,
    SUPABASE_CA_CERT_PATH: '',
    JWT_SECRET: testJwtSecret,
    DEMO_FAN_EMAIL: 'demofan@krikbuzz.test',
    DEMO_FAN_PASSWORD: 'TestPassword123!',
    DEMO_FAN_NAME: 'Demo Fan',
    ADMIN_SEED_EMAIL: 'admin@krikbuzz.test',
    ADMIN_SEED_PASSWORD: 'AdminTestPassword123!',
    ADMIN_SEED_NAME: 'Test Admin',
  };

  // Apply approved migrations 001 and 002 + synthetic seed strictly to krikbuzz_test.
  execFileSync(process.execPath, ['backend/dist/db/migrate.js'], {
    env: safeChildEnv,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, ['backend/dist/db/seed.js'], {
    env: safeChildEnv,
    stdio: 'inherit',
  });

  const pool = new Pool({ connectionString: dbUrl, max: 25 });
  const simRunner = createDemoSimulatorRunner(pool);
  const deterministicModeration = createModerationService({
    provider: {
      name: 'ci-deterministic',
      model: 'ci-mock-model',
      isConfigured: true,
      generateStructuredJson: async () => ({
        rawText: JSON.stringify({ allowed: true, category: 'approved', reasonCode: 'safe_chat' }),
        model: 'ci-mock-model',
        latencyMs: 1,
      }),
    },
    logger: createLogger('silent'),
  });
  const app = createApp({
    nodeEnv: 'test',
    dbPool: pool,
    bcryptSaltRounds: 4,
    authRateLimit: { max: 1000, windowMs: 60_000 },
    moderationService: deterministicModeration,
    onSimulate: (matchId) => simRunner(matchId, { force: true, nextIntervalMs: 2500 }),
    tokenConfig: {
      secret: testJwtSecret,
      expiresIn: '1h',
      issuer: 'krikbuzz-live',
      audience: 'krikbuzz-live-api',
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const results = {};

  try {
    // Clean only test prediction/ball state in krikbuzz_test so repeated runs are deterministic.
    await pool.query(`UPDATE matches SET current_cycle_id = NULL WHERE id = 'demo'`);
    await pool.query(`DELETE FROM predictions WHERE match_id = 'demo'`);
    await pool.query(`DELETE FROM balls WHERE match_id = 'demo'`);
    await pool.query(`DELETE FROM match_cycles WHERE match_id = 'demo'`);
    await pool.query(`DELETE FROM users WHERE email LIKE 'fan%@krikbuzz.test'`);
    const matchRes = await pool.query(
      `SELECT id, home_team_id, away_team_id FROM matches WHERE id = 'demo'`,
    );
    const match = matchRes.rows[0];
    assert.ok(match, 'Seeded demo match must exist');

    const cycleRes = await pool.query(
      `INSERT INTO match_cycles (match_id, cycle_number, status)
       VALUES ('demo', 1, 'live')
       RETURNING id`,
    );
    const cycle1Id = cycleRes.rows[0].id;
    await pool.query(
      `INSERT INTO innings (match_cycle_id, innings_number, batting_team_id, bowling_team_id, status)
       VALUES ($1, 1, $2, $3, 'live')`,
      [cycle1Id, match.home_team_id, match.away_team_id],
    );
    await pool.query(
      `UPDATE matches
       SET status = 'live', last_seq = 0, current_cycle_id = $1, current_state = NULL, next_delivery_at = NOW()
       WHERE id = 'demo'`,
      [cycle1Id],
    );

    // Helper to sign up a test fan and return token + user.
    const signupFan = async (idx) => {
      const res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `fan${idx}@krikbuzz.test`,
          password: 'TestPassword123!',
          name: `Test Fan ${String(idx).padStart(2, '0')}`,
        }),
      });
      assert.equal(res.status, 201, `Signup fan ${idx} failed`);
      return res.json();
    };

    // TEST A: Duplicate prediction race (1 fan, 20 simultaneous requests)
    const fan1 = await signupFan(1);
    const dupResponses = await Promise.all(
      Array.from({ length: 20 }, () =>
        fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fan1.token}`,
          },
          body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
        }),
      ),
    );
    const dupStatuses = dupResponses.map((r) => r.status);
    const dup201 = dupStatuses.filter((s) => s === 201).length;
    const dup409 = dupStatuses.filter((s) => s === 409).length;
    assert.equal(dup201, 1, `Expected 1 HTTP 201, got ${dup201}`);
    assert.equal(dup409, 19, `Expected 19 HTTP 409, got ${dup409}`);
    const countA = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM predictions WHERE user_id = $1 AND match_cycle_id = $2',
      [fan1.user.id, cycle1Id],
    );
    assert.equal(countA.rows[0].cnt, 1);
    results.duplicateRace = { requests: 20, status201: dup201, status409: dup409, persisted: 1 };

    // Privacy check BEFORE over locks: lockedDistribution must be null
    const meBeforeLock = await fetch(`${baseUrl}/api/matches/demo/predictions/me`, {
      headers: { Authorization: `Bearer ${fan1.token}` },
    }).then((r) => r.json());
    assert.equal(meBeforeLock.lockedDistribution, null, 'Distribution must be hidden before lock');
    results.privacyBeforeLock = 'pass';

    // TEST B: 50 different fans submitting concurrently for over 0
    const fans = await Promise.all(Array.from({ length: 50 }, (_, i) => signupFan(i + 2)));
    const buckets = ['0-5', '6-10', '11+'];
    const latencies = [];
    const multiStatuses = await Promise.all(
      fans.map(async (fan, i) => {
        const start = performance.now();
        const res = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fan.token}`,
          },
          body: JSON.stringify({ innings: 1, over: 0, bucket: buckets[i % 3] }),
        });
        latencies.push(performance.now() - start);
        return res.status;
      }),
    );
    const multi201 = multiStatuses.filter((s) => s === 201).length;
    assert.equal(multi201, 50, `Expected 50 HTTP 201, got ${multi201}`);
    const sortedLat = latencies.sort((a, b) => a - b);
    results.multipleFans = {
      fans: 50,
      status201: multi201,
      p50Ms: percentile(sortedLat, 50),
      p95Ms: percentile(sortedLat, 95),
      p99Ms: percentile(sortedLat, 99),
    };

    // TEST C: Prediction vs first delivery race (locks over 0 immediately)
    const racerFan = await signupFan(60);
    const [racePredRes, raceSimResult] = await Promise.all([
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${racerFan.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
      }),
      simRunner('demo', { force: true, nextIntervalMs: 2500 }),
    ]);
    assert.ok(raceSimResult.applied, 'First delivery must apply');
    assert.ok(
      racePredRes.status === 201 || racePredRes.status === 409,
      `Race prediction must be 201 or 409, got ${racePredRes.status}`,
    );

    // After first delivery committed, a late prediction for over 0 MUST return 409
    const lateFan = await signupFan(61);
    const lateRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lateFan.token}`,
      },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    assert.equal(lateRes.status, 409, 'Late prediction after first delivery must be 409');
    results.firstDeliveryRace = {
      racerStatus: racePredRes.status,
      lateStatus: lateRes.status,
      firstDeliverySeq: raceSimResult.seq,
    };

    // Verify lock status & community distribution exposed after locking
    const meAfterLock = await fetch(`${baseUrl}/api/matches/demo/predictions/me`, {
      headers: { Authorization: `Bearer ${fan1.token}` },
    }).then((r) => r.json());
    assert.ok(meAfterLock.lockedDistribution !== null, 'Distribution must be visible after lock');
    assert.ok(meAfterLock.lockedDistribution.total >= 51);

    // TEST C2: Explicitly verify locking works on wide and no-ball first deliveries via OVER_STARTED
    const { createMatchState, applyDelivery } = await import('../shared/dist/index.js');
    const homeIds = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h9', 'h10', 'h11'];
    const awayIds = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', 'a11'];
    for (const extraType of ['wide', 'no_ball']) {
      const mState = createMatchState({
        matchId: 'lock-check',
        homeTeamId: 'home',
        awayTeamId: 'away',
        homePlayerIds: homeIds,
        awayPlayerIds: awayIds,
        oversPerInnings: 2,
      });
      const res = applyDelivery(mState, {
        seq: 1,
        strikerId: 'h1',
        nonStrikerId: 'h2',
        bowlerId: 'a1',
        batterRuns: 0,
        extraType,
        extraRuns: 1,
        boundary: 'none',
      });
      assert.ok(
        res.events.some((e) => e.type === 'OVER_STARTED' && e.overNumber === 0),
        `OVER_STARTED must fire on first-ball ${extraType}`,
      );
      assert.equal(res.state.currentInnings.currentOver.deliveryEvents, 1);
      assert.equal(res.state.currentInnings.currentOver.legalBalls, 0);
    }
    results.wideAndNoBallLock = 'pass';

    // TEST D: Settlement integrity (all 9 combinations + boundary totals 5, 6, 10, 11 + concurrent idempotency)
    const testUsers = fans.slice(0, 12);
    const boundaryCases = [
      { over: 10, actualRuns: 5, expectedBucket: '0-5' },
      { over: 11, actualRuns: 6, expectedBucket: '6-10' },
      { over: 12, actualRuns: 10, expectedBucket: '6-10' },
      { over: 13, actualRuns: 11, expectedBucket: '11+' },
    ];
    for (const bc of boundaryCases) {
      assert.equal(getRunsBucket(bc.actualRuns), bc.expectedBucket);
      for (let i = 0; i < 3; i++) {
        await pool.query(
          `INSERT INTO predictions (user_id, match_id, match_cycle_id, innings_number, over_number, bucket, status)
           VALUES ($1, 'demo', $2, 1, $3, $4, 'pending')`,
          [testUsers[i].user.id, cycle1Id, bc.over, buckets[i]],
        );
      }

      // Lock first, then run 5 concurrent settlements
      await withTransaction(pool, (client) =>
        lockOverPredictionsInTx(client, {
          cycleId: cycle1Id,
          inningsNumber: 1,
          overNumber: bc.over,
        }),
      );
      const settleStart = performance.now();
      const settleResults = await Promise.all(
        Array.from({ length: 5 }, () =>
          withTransaction(pool, (client) =>
            settleOverPredictionsInTx(client, {
              cycleId: cycle1Id,
              inningsNumber: 1,
              overNumber: bc.over,
              actualRuns: bc.actualRuns,
            }),
          ),
        ),
      );
      const totalSettledAcrossAll = settleResults.reduce((acc, r) => acc + r.settledCount, 0);
      assert.equal(totalSettledAcrossAll, 3, 'Settlement must update each row exactly once');
      if (bc.over === 10) {
        results.settlementLatencyMs = Number((performance.now() - settleStart).toFixed(2));
      }

      // Compare SQL awarded_points against shared calculatePredictionPoints()
      const rows = await pool.query(
        `SELECT bucket, actual_runs, awarded_points, status
         FROM predictions
         WHERE match_cycle_id = $1 AND innings_number = 1 AND over_number = $2`,
        [cycle1Id, bc.over],
      );
      for (const r of rows.rows) {
        assert.equal(r.status, 'settled');
        assert.equal(r.actual_runs, bc.actualRuns);
        assert.equal(
          r.awarded_points,
          calculatePredictionPoints(r.bucket, getRunsBucket(bc.actualRuns)),
        );
      }
    }
    results.settlementIntegrity = 'pass (all 9 combos, totals 5/6/10/11, 5x concurrent idempotent)';

    // TEST E: Transaction rollback verification
    const seqBeforeRollback = Number(
      (await pool.query(`SELECT last_seq FROM matches WHERE id = 'demo'`)).rows[0].last_seq,
    );
    await assert.rejects(
      () =>
        withTransaction(pool, async (client) => {
          await client.query(`UPDATE matches SET last_seq = last_seq + 99 WHERE id = 'demo'`);
          await client.query(
            `INSERT INTO predictions (user_id, match_id, match_cycle_id, innings_number, over_number, bucket, status)
             VALUES ($1, 'demo', $2, 1, 18, '0-5', 'pending')`,
            [fan1.user.id, cycle1Id],
          );
          throw new Error('SIMULATED_ROLLBACK_FAILURE');
        }),
      /SIMULATED_ROLLBACK_FAILURE/,
    );
    const seqAfterRollback = Number(
      (await pool.query(`SELECT last_seq FROM matches WHERE id = 'demo'`)).rows[0].last_seq,
    );
    const rolledBackPred = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM predictions WHERE user_id = $1 AND over_number = 18`,
      [fan1.user.id],
    );
    assert.equal(seqAfterRollback, seqBeforeRollback);
    assert.equal(rolledBackPred.rows[0].cnt, 0);
    results.transactionRollback = 'pass';

    // TEST F: Leaderboard tie-breaking & cycle isolation
    const lb1 = await queryLeaderboardForCycle(pool, cycle1Id);
    assert.ok(lb1.length >= 3, 'Leaderboard should include settled test fans');
    assert.equal(lb1[0].rank, 1);

    const cycle2Res = await pool.query(
      `INSERT INTO match_cycles (match_id, cycle_number, status)
       VALUES ('demo', 2, 'live')
       RETURNING id`,
    );
    const cycle2Id = cycle2Res.rows[0].id;
    const lb2 = await queryLeaderboardForCycle(pool, cycle2Id);
    assert.equal(lb2.length, 0, 'Cycle 2 leaderboard must NOT leak Cycle 1 points');
    results.leaderboardAndCycleIsolation = {
      cycle1Entries: lb1.length,
      cycle2Entries: lb2.length,
      topRankPoints: lb1[0].totalPoints,
    };

    // TEST G: Real PostgreSQL fan chat, moderation rejection, rate limit & cursor pagination
    await pool.query(`DELETE FROM chat_messages WHERE match_id = 'demo'`);
    const chatFanA = await signupFan(70);
    const chatFanB = await signupFan(71);

    // 6 concurrent messages from chatFanA -> exactly 5 accepted (201) and 1 rate-limited (429)
    const burst = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        fetch(`${baseUrl}/api/matches/demo/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${chatFanA.token}`,
          },
          body: JSON.stringify({ text: `Great shot ${idx + 1}!` }),
        }),
      ),
    );
    const burstStatuses = burst.map((r) => r.status);
    assert.equal(burstStatuses.filter((s) => s === 201).length, 5, '5 chat msgs must pass');
    assert.equal(burstStatuses.filter((s) => s === 429).length, 1, '6th chat msg must be 429');

    // Separate fan has independent quota
    const fanBPost = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${chatFanB.token}`,
      },
      body: JSON.stringify({ text: 'Fan B cheering!' }),
    });
    assert.equal(fanBPost.status, 201);

    // Abusive message returns 422 and never enters public history
    const fanC = await signupFan(72);
    const badPost = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanC.token}`,
      },
      body: JSON.stringify({ text: 'I will kill you!' }),
    });
    assert.equal(badPost.status, 422);

    // Cursor pagination collects all 6 approved messages with zero duplicates or omissions
    const seenIds = new Set();
    let cursor = null;
    let pages = 0;
    do {
      const qs = cursor ? `?limit=2&cursor=${encodeURIComponent(cursor)}` : '?limit=2';
      const pageRes = await fetch(`${baseUrl}/api/matches/demo/chat${qs}`).then((r) => r.json());
      for (const m of pageRes.messages) {
        assert.ok(!seenIds.has(m.id), `Duplicate chat message ID in pagination: ${m.id}`);
        assert.ok(!m.text.includes('kill you'), 'Rejected message leaked into history');
        seenIds.add(m.id);
      }
      cursor = pageRes.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    assert.equal(seenIds.size, 6, `Expected 6 unique approved messages, got ${seenIds.size}`);
    results.chatIntegration = {
      fanABurst201: 5,
      fanABurst429: 1,
      fanBIndependent201: true,
      abusiveRejected422: true,
      paginatedUniqueMessages: seenIds.size,
      pages,
    };

    // TEST H: Admin-only /simulate RBAC check (401 unauthenticated, 403 fan role)
    const simUnauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(simUnauth.status, 401, 'Unauthenticated /simulate must return 401');
    const simFan = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chatFanA.token}` },
    });
    assert.equal(simFan.status, 403, 'Fan role on /simulate must return 403');
    results.adminRbac = { unauthStatus: simUnauth.status, fanStatus: simFan.status };

    console.log(JSON.stringify({ status: 'PASS', results }, null, 2));
  } finally {
    server.close();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
