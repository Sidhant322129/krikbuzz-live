/**
 * Real PostgreSQL Anti-Starvation & Concurrent liveFirst Claiming Verification.
 *
 * Uses strictly isolated loopback krikbuzz_test inside temporary match_ids
 * (cleaned up in finally) so existing demo data is never touched.
 *
 * Proves:
 *  1. Single-worker fairness: with batchSize=6 (staleSlots=2, freshSlots=4),
 *     10 stale (>60s) rows drain strictly FIFO under continuous fresh overload.
 *  2. Concurrent race safety (70 rounds x 4 independent prewarmed connections):
 *     disjoint 6-row batches (24 unique seqs/round), zero overlaps, zero short
 *     batches, and exact DB claim-token ownership match per worker.
 *  3. Guard rails: held row locks skipped cleanly, expired lease reclaimable,
 *     expired worker cannot overwrite active lease or finalized AI row,
 *     fallback/generated rows never reclaimed, and zero eligible rows returns [].
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { assertConnectedDatabaseIsTest, assertSafeLocalTestDbUrl } from './assert-test-db.mjs';
import { createCommentaryRepository } from '../backend/dist/repositories/commentary.repository.js';

const { Pool } = pg;
const DB_URL = assertSafeLocalTestDbUrl(
  process.env.TEST_DATABASE_URL ||
    'postgresql://krikbuzz_test:krikbuzz_local_test_pw_only@127.0.0.1:55432/krikbuzz_test',
  'TEST_DATABASE_URL',
);
const pool = new Pool({ connectionString: DB_URL, max: 6 });

async function createSyntheticMatch(client, prefix) {
  const matchId = `${prefix}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const teamA = crypto.randomUUID();
  const teamB = crypto.randomUUID();
  const p1 = crypto.randomUUID();
  const p2 = crypto.randomUUID();
  const p3 = crypto.randomUUID();
  const cycleId = crypto.randomUUID();
  const innId = crypto.randomUUID();
  const codeSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  await client.query(
    `INSERT INTO teams (id, name, short_code, primary_color) VALUES
     ($1, $5, $3, '#111111'),
     ($2, $6, $4, '#222222')`,
    [teamA, teamB, `A${codeSuffix}`, `B${codeSuffix}`, `Alpha ${matchId}`, `Beta ${matchId}`],
  );
  await client.query(
    `INSERT INTO players (id, team_id, name, role, jersey_number) VALUES
     ($1, $4, 'Alpha Bat 1', 'batter', 1),
     ($2, $4, 'Alpha Bat 2', 'batter', 2),
     ($3, $5, 'Beta Bowl 1', 'bowler', 11)`,
    [p1, p2, p3, teamA, teamB],
  );
  await client.query(
    `INSERT INTO matches (id, title, home_team_id, away_team_id, overs_per_innings, status, current_cycle_id, last_seq)
     VALUES ($1, 'Commentary Claim Test', $2, $3, 20, 'live', NULL, 0)`,
    [matchId, teamA, teamB],
  );
  await client.query(
    `INSERT INTO match_cycles (id, match_id, cycle_number, status) VALUES ($1, $2, 1, 'live')`,
    [cycleId, matchId],
  );
  await client.query(`UPDATE matches SET current_cycle_id = $1 WHERE id = $2`, [cycleId, matchId]);
  await client.query(
    `INSERT INTO innings (id, match_cycle_id, innings_number, batting_team_id, bowling_team_id, status)
     VALUES ($1, $2, 1, $3, $4, 'live')`,
    [innId, cycleId, teamA, teamB],
  );
  return { matchId, teamA, teamB, p1, p2, p3, cycleId, innId };
}

async function cleanupMatch(client, m) {
  await client.query(`DELETE FROM matches WHERE id = $1`, [m.matchId]).catch(() => undefined);
  await client
    .query(`DELETE FROM players WHERE team_id IN ($1, $2)`, [m.teamA, m.teamB])
    .catch(() => undefined);
  await client
    .query(`DELETE FROM teams WHERE id IN ($1, $2)`, [m.teamA, m.teamB])
    .catch(() => undefined);
}

async function insertBall(client, m, seq, ageSeconds, extras = {}) {
  const ballId = crypto.randomUUID();
  const extraType = extras.extraType ?? 'none';
  const extraRuns = extras.extraRuns ?? 0;
  const secondaryExtraType = extras.secondaryExtraType ?? 'none';
  const secondaryExtraRuns = extras.secondaryExtraRuns ?? 0;
  const batterRuns = extras.batterRuns ?? (extraType === 'none' ? 1 : 0);
  const totalRuns = batterRuns + extraRuns;
  await client.query(
    `INSERT INTO balls (
       id, match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
       legal_ball_count, striker_id, non_striker_id, bowler_id,
       batter_runs, extra_runs, extra_type, secondary_extra_type, secondary_extra_runs,
       total_runs, is_wicket, is_legal_delivery, bowled_at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,false,$17,NOW() - make_interval(secs => $18))`,
    [
      ballId,
      m.matchId,
      m.cycleId,
      m.innId,
      seq,
      Math.floor((seq - 1) / 6),
      ((seq - 1) % 6) + 1,
      m.p1,
      m.p2,
      m.p3,
      batterRuns,
      extraRuns,
      extraType,
      secondaryExtraType,
      secondaryExtraRuns,
      totalRuns,
      extraType === 'none',
      ageSeconds,
    ],
  );
  await client.query(
    `INSERT INTO ball_commentary (ball_id, status, source, commentary_text, model_name, error_code)
     VALUES ($1, 'pending', 'none', NULL, NULL, NULL)`,
    [ballId],
  );
  return { seq, ballId };
}

try {
  await assertConnectedDatabaseIsTest(pool);
  // Prewarm 4 independent pool connections for real concurrency
  const warmed = await Promise.all([
    pool.connect(),
    pool.connect(),
    pool.connect(),
    pool.connect(),
  ]);
  for (const c of warmed) c.release();

  const repo = createCommentaryRepository(pool);
  const client = await pool.connect();
  let mFair;
  let mRace;
  try {
    // --- Part 1: Single-worker fairness (2 stale / 4 fresh FIFO drain) ---
    mFair = await createSyntheticMatch(client, 'starv');
    let nextSeq = 1;
    const staleSeqs = [];
    for (let i = 0; i < 10; i++)
      staleSeqs.push((await insertBall(client, mFair, nextSeq++, 189 - i)).seq);
    for (let i = 0; i < 6; i++) await insertBall(client, mFair, nextSeq++, 2);

    const staleOrder = [];
    const perCycleCounts = [];
    const seenFair = new Set();
    for (let round = 0; round < 6; round++) {
      if (round > 0) {
        for (let k = 0; k < 5; k++) await insertBall(client, mFair, nextSeq++, 1);
      }
      const token = `tok_${round}`;
      const claimed = await repo.claimPendingCommentary(mFair.matchId, 6, token, {
        liveFirst: true,
      });
      assert.equal(claimed.length, 6, `round ${round} should claim full batch of 6`);
      let staleInRound = 0;
      let freshInRound = 0;
      for (const row of claimed) {
        const seq = Number(row.seq);
        assert.equal(seenFair.has(seq), false, `duplicate claim detected for seq ${seq}`);
        seenFair.add(seq);
        if (staleSeqs.includes(seq)) {
          staleInRound += 1;
          staleOrder.push(seq);
        } else {
          freshInRound += 1;
        }
        const saved = await repo.saveCommentaryBySeq({
          matchId: mFair.matchId,
          seq,
          text: `Verified line #${seq}`,
          status: 'fallback',
          source: 'fallback',
          modelName: null,
          errorCode: 'starvation_test',
          expectedClaimToken: token,
        });
        assert.equal(saved, true);
      }
      perCycleCounts.push({ round, staleInRound, freshInRound });
    }
    assert.deepEqual(staleOrder, staleSeqs);
    assert.equal(perCycleCounts[0].staleInRound, 2);
    assert.equal(perCycleCounts[0].freshInRound, 4);
    assert.equal(perCycleCounts[4].staleInRound, 2);
    assert.equal(perCycleCounts[5].staleInRound, 0);
    assert.equal(perCycleCounts[5].freshInRound, 6);

    const remainingStale = await client.query(
      `SELECT COUNT(*)::int AS cnt
       FROM ball_commentary bc
       INNER JOIN balls b ON b.id = bc.ball_id
       WHERE b.match_id = $1 AND bc.status = 'pending' AND b.bowled_at < NOW() - INTERVAL '60 seconds'`,
      [mFair.matchId],
    );
    assert.equal(remainingStale.rows[0].cnt, 0);

    // --- Part 2: Concurrent 4-worker x 70-round race verification ---
    mRace = await createSyntheticMatch(client, 'race');
    const TOTAL_RACE_ROWS = 240;
    await client.query(
      `WITH gen AS (SELECT generate_series(1, $1) AS s),
       ins AS (
         INSERT INTO balls (
           match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
           legal_ball_count, striker_id, non_striker_id, bowler_id,
           batter_runs, extra_runs, extra_type, secondary_extra_type, secondary_extra_runs,
           total_runs, is_wicket, is_legal_delivery, bowled_at
         )
         SELECT $2, $3::uuid, $4::uuid, s, (s - 1) / 6, ((s - 1) % 6) + 1,
                ((s - 1) % 6) + 1, $5::uuid, $6::uuid, $7::uuid,
                CASE WHEN s = 1 THEN 0 ELSE 1 END,
                CASE WHEN s = 1 THEN 3 ELSE 0 END,
                CASE WHEN s = 1 THEN 'no_ball' ELSE 'none' END,
                CASE WHEN s = 1 THEN 'bye' ELSE 'none' END,
                CASE WHEN s = 1 THEN 2 ELSE 0 END,
                CASE WHEN s = 1 THEN 3 ELSE 1 END,
                false,
                CASE WHEN s = 1 THEN false ELSE true END,
                CASE WHEN s <= $8
                  THEN NOW() - make_interval(secs => 300 - s)
                  ELSE NOW() - make_interval(secs => 2)
                END
         FROM gen
         RETURNING id
       )
       INSERT INTO ball_commentary (ball_id, status, source, commentary_text, model_name, error_code)
       SELECT id, 'pending', 'none', NULL, NULL, NULL FROM ins`,
      [
        TOTAL_RACE_ROWS,
        mRace.matchId,
        mRace.cycleId,
        mRace.innId,
        mRace.p1,
        mRace.p2,
        mRace.p3,
        TOTAL_RACE_ROWS / 2,
      ],
    );

    const ROUNDS = 70;
    const WORKERS = 4;
    let overlapRounds = 0;
    let shortRounds = 0;
    let ownershipMismatches = 0;
    let secondaryExtrasPropagated = false;

    for (let r = 0; r < ROUNDS; r++) {
      await client.query(
        `UPDATE ball_commentary bc
         SET status = 'pending', source = 'none', commentary_text = NULL, model_name = NULL, error_code = NULL, updated_at = NOW()
         FROM balls b
         WHERE b.id = bc.ball_id AND b.match_id = $1`,
        [mRace.matchId],
      );
      const tokens = Array.from(
        { length: WORKERS },
        (_, w) => `r${r}_w${w}_${crypto.randomBytes(3).toString('hex')}`,
      );
      const results = await Promise.all(
        tokens.map((tok) =>
          repo.claimPendingCommentary(mRace.matchId, 6, tok, { liveFirst: true }),
        ),
      );
      const seen = new Set();
      let roundOverlap = false;
      let roundShort = false;
      for (const rows of results) {
        if (rows.length !== 6) roundShort = true;
        for (const row of rows) {
          const seq = Number(row.seq);
          if (seq === 1 && row.secondary_extra_type === 'bye' && row.secondary_extra_runs === 2) {
            secondaryExtrasPropagated = true;
          }
          if (seen.has(seq)) roundOverlap = true;
          seen.add(seq);
        }
      }
      assert.equal(seen.size, 24, `round ${r} expected 24 unique seqs, got ${seen.size}`);
      if (roundOverlap) overlapRounds += 1;
      if (roundShort) shortRounds += 1;

      const dbRes = await client.query(
        `SELECT b.seq, bc.error_code FROM ball_commentary bc JOIN balls b ON b.id = bc.ball_id
         WHERE b.match_id = $1 AND bc.error_code LIKE 'claimed:%'`,
        [mRace.matchId],
      );
      const ownerBySeq = new Map(dbRes.rows.map((row) => [Number(row.seq), row.error_code]));
      for (let w = 0; w < WORKERS; w++) {
        const expected = `claimed:${tokens[w]}`;
        for (const row of results[w]) {
          if (ownerBySeq.get(Number(row.seq)) !== expected) ownershipMismatches += 1;
        }
      }
    }
    assert.equal(overlapRounds, 0);
    assert.equal(shortRounds, 0);
    assert.equal(ownershipMismatches, 0);
    assert.equal(
      secondaryExtrasPropagated,
      true,
      'secondary_extra_type/runs must be returned on claim',
    );

    // Also verify listPendingCommentary returns secondary extras cleanly
    const listedPending = await repo.listPendingCommentary(mRace.matchId, 5);
    const seq1Listed = listedPending.find((r) => Number(r.seq) === 1);
    assert.equal(seq1Listed?.secondary_extra_type, 'bye');
    assert.equal(seq1Listed?.secondary_extra_runs, 2);

    // --- Part 3: Edge cases (held locks, expired vs active lease, fallback/generated, 0 eligible, overwrite guard) ---
    await client.query(
      `UPDATE ball_commentary bc
       SET status = 'fallback', source = 'fallback', commentary_text = 'fb', error_code = NULL, updated_at = NOW()
       FROM balls b WHERE b.id = bc.ball_id AND b.match_id = $1`,
      [mRace.matchId],
    );
    // 0 eligible rows -> []
    const noneClaimed = await repo.claimPendingCommentary(mRace.matchId, 6, 'empty_tok', {
      liveFirst: true,
    });
    assert.equal(noneClaimed.length, 0);

    // Setup 1 generated AI row, 1 fallback row, 1 expired lease, 1 active lease, 1 row locked by another txn, 1 unclaimed
    await client.query(
      `UPDATE ball_commentary bc
       SET status = 'generated', source = 'ai', commentary_text = 'ai text', error_code = NULL, updated_at = NOW()
       FROM balls b WHERE b.id = bc.ball_id AND b.match_id = $1 AND b.seq = 1`,
      [mRace.matchId],
    );
    await client.query(
      `UPDATE ball_commentary bc
       SET status = 'pending', source = 'none', commentary_text = NULL, error_code = 'claimed:expired_old', updated_at = NOW() - INTERVAL '45 seconds'
       FROM balls b WHERE b.id = bc.ball_id AND b.match_id = $1 AND b.seq = 2`,
      [mRace.matchId],
    );
    await client.query(
      `UPDATE ball_commentary bc
       SET status = 'pending', source = 'none', commentary_text = NULL, error_code = 'claimed:active_other', updated_at = NOW()
       FROM balls b WHERE b.id = bc.ball_id AND b.match_id = $1 AND b.seq = 3`,
      [mRace.matchId],
    );
    await client.query(
      `UPDATE ball_commentary bc
       SET status = 'pending', source = 'none', commentary_text = NULL, error_code = NULL, updated_at = NOW()
       FROM balls b WHERE b.id = bc.ball_id AND b.match_id = $1 AND b.seq IN (4, 5)`,
      [mRace.matchId],
    );
    // Hold row lock on seq 4 inside an open transaction
    const lockClient = await pool.connect();
    let reclaimed;
    try {
      await lockClient.query('BEGIN');
      await lockClient.query(
        `SELECT bc.id FROM ball_commentary bc JOIN balls b ON b.id = bc.ball_id
         WHERE b.match_id = $1 AND b.seq = 4 FOR UPDATE`,
        [mRace.matchId],
      );
      reclaimed = await repo.claimPendingCommentary(mRace.matchId, 6, 'new_owner', {
        liveFirst: true,
      });
      const reclaimedSeqs = reclaimed.map((r) => Number(r.seq)).sort((a, b) => a - b);
      // Should claim expired seq 2 and unlocked seq 5 ONLY (never AI 1, active 3, locked 4, or fallback 6+)
      assert.deepEqual(reclaimedSeqs, [2, 5]);
      await lockClient.query('ROLLBACK');
    } finally {
      lockClient.release();
    }

    // Expired worker CANNOT overwrite active lease (seq 3) or newly claimed (seq 2) or AI row (seq 1)
    const overwriteActive = await repo.saveCommentaryBySeq({
      matchId: mRace.matchId,
      seq: 3,
      text: 'stale overwrite',
      status: 'fallback',
      source: 'fallback',
      modelName: null,
      errorCode: 'stale',
      expectedClaimToken: 'expired_old',
    });
    const overwriteReclaimed = await repo.saveCommentaryBySeq({
      matchId: mRace.matchId,
      seq: 2,
      text: 'stale overwrite',
      status: 'fallback',
      source: 'fallback',
      modelName: null,
      errorCode: 'stale',
      expectedClaimToken: 'expired_old',
    });
    const overwriteAi = await repo.saveCommentaryBySeq({
      matchId: mRace.matchId,
      seq: 1,
      text: 'stale fallback over ai',
      status: 'fallback',
      source: 'fallback',
      modelName: null,
      errorCode: 'stale',
      expectedClaimToken: 'expired_old',
    });
    assert.equal(overwriteActive, false);
    assert.equal(overwriteReclaimed, false);
    assert.equal(overwriteAi, false);

    // FIFO limit=1 fallback branch check
    const single = await repo.claimPendingCommentary(mRace.matchId, 1, 'solo_tok', {
      liveFirst: true,
    });
    assert.deepEqual(
      single.map((r) => Number(r.seq)),
      [4],
    );

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          singleWorkerFairness: {
            staleSeeded: staleSeqs.length,
            staleDrainedInOrder: staleOrder.length,
            fifoExactMatch: true,
            remainingStalePending: remainingStale.rows[0].cnt,
            perCycleCounts,
          },
          concurrentLiveFirst: {
            rounds: ROUNDS,
            workers: WORKERS,
            limit: 6,
            overlapRounds,
            shortRounds,
            ownershipMismatches,
          },
          guardChecks: {
            zeroEligibleReturnedEmpty: true,
            heldLockSkipped: true,
            expiredLeaseReclaimed: true,
            activeAndTerminalSkipped: true,
            expiredOverwriteBlocked: true,
            aiOverwriteBlocked: true,
            limitOneFifoPassed: true,
            secondaryExtrasPropagated,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    if (mFair) await cleanupMatch(client, mFair);
    if (mRace) await cleanupMatch(client, mRace);
    client.release();
  }
} finally {
  await pool.end();
}
