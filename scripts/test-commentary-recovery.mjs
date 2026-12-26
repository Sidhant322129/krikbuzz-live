import assert from 'node:assert/strict';
import pg from 'pg';
import { createCommentaryRepository } from '../backend/dist/repositories/commentary.repository.js';
import { assertConnectedDatabaseIsTest, assertSafeLocalTestDbUrl } from './assert-test-db.mjs';

const { Pool } = pg;

const dbUrl = assertSafeLocalTestDbUrl(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');

const pool = new Pool({ connectionString: dbUrl, max: 10 });
const repo = createCommentaryRepository(pool);

try {
  await assertConnectedDatabaseIsTest(pool);
  // Ensure any existing balls in demo have pending rows for the concurrency claim test
  await pool.query(
    `UPDATE ball_commentary bc
     SET status = 'pending', source = 'none', error_code = NULL, commentary_text = NULL
     FROM balls b
     WHERE bc.ball_id = b.id AND b.match_id = 'demo'`,
  );

  // Two concurrent workers race to claim pending commentary rows via FOR UPDATE SKIP LOCKED
  const [workerA, workerB] = await Promise.all([
    repo.claimPendingCommentary('demo', 20),
    repo.claimPendingCommentary('demo', 20),
  ]);
  const seqA = workerA.map((r) => Number(r.seq));
  const seqB = workerB.map((r) => Number(r.seq));
  const overlap = seqA.filter((s) => seqB.includes(s));
  assert.equal(overlap.length, 0, `Concurrent workers claimed duplicate seqs: ${overlap}`);

  const claimedSeqs = [...seqA, ...seqB];
  assert.ok(claimedSeqs.length > 0, 'Expected at least 1 claimed pending commentary row');

  // Verify AI result saves and late fallback CANNOT overwrite it
  const firstSeq = claimedSeqs[0];
  const savedAi = await repo.saveCommentaryBySeq({
    matchId: 'demo',
    seq: firstSeq,
    text: 'Verified AI commentary line.',
    status: 'generated',
    source: 'ai',
    modelName: 'gemini-3.5-flash-lite',
    errorCode: null,
  });
  assert.equal(savedAi, true);

  const overwrittenByFallback = await repo.saveCommentaryBySeq({
    matchId: 'demo',
    seq: firstSeq,
    text: 'Late fallback must be ignored.',
    status: 'fallback',
    source: 'fallback',
    modelName: null,
    errorCode: 'late_fallback',
  });
  assert.equal(overwrittenByFallback, false, 'Late fallback must NOT overwrite valid AI result');

  // Mark remaining claimed rows as fallback honestly
  for (const seq of claimedSeqs.slice(1)) {
    await repo.saveCommentaryBySeq({
      matchId: 'demo',
      seq,
      text: 'Deterministic fallback commentary.',
      status: 'fallback',
      source: 'fallback',
      modelName: null,
      errorCode: 'quota_exhausted',
    });
  }

  const stats = await repo.getCommentaryCoverageStats('demo');
  assert.ok(stats.generated >= 1, 'Expected at least 1 AI-generated row');
  assert.equal(stats.fallback, claimedSeqs.length - 1, 'Remaining claimed rows should be fallback');

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        workerAClaimed: seqA.length,
        workerBClaimed: seqB.length,
        duplicateClaims: overlap.length,
        lateFallbackBlocked: !overwrittenByFallback,
        coverageStats: stats,
      },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
