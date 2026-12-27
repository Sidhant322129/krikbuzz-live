/**
 * Isolated Local PostgreSQL Storage & Duplicate-Index Benchmark.
 *
 * Fails closed unless TEST_DATABASE_URL points strictly to loopback krikbuzz_test.
 * Measures real table + index sizes inside a dedicated temporary schema inside
 * krikbuzz_test (dropped in finally), compares WITH vs WITHOUT the two duplicate
 * indexes documented in 003_drop_duplicate_ball_indexes.sql.proposed, and projects
 * 1-day, 7-day, 30-day, and 60-day growth against Supabase's 500 MB free tier.
 */
import pg from 'pg';
import { assertConnectedDatabaseIsTest, assertSafeLocalTestDbUrl } from './assert-test-db.mjs';

const { Pool } = pg;
const dbUrl = assertSafeLocalTestDbUrl(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');
const pool = new Pool({ connectionString: dbUrl, max: 4 });
const SCHEMA = 'krikbuzz_storage_bench_tmp';
const SAMPLE_ROWS = 3456; // 1/10th of a continuous 24h day (34,560 deliveries) for fast, exact scaling
const SCALE = 10;
const SUPABASE_FREE_LIMIT_BYTES = 500 * 1024 * 1024;

async function measureSizes(client) {
  const res = await client.query(
    `SELECT
       relname,
       pg_relation_size(c.oid) AS heap_bytes,
       pg_indexes_size(c.oid) AS index_bytes,
       pg_total_relation_size(c.oid) AS total_bytes
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1
       AND relname IN ('balls', 'ball_commentary')
     ORDER BY relname ASC`,
    [SCHEMA],
  );
  const byTable = {};
  let combinedBytes = 0;
  for (const r of res.rows) {
    const row = {
      heapBytes: Number(r.heap_bytes),
      indexBytes: Number(r.index_bytes),
      totalBytes: Number(r.total_bytes),
    };
    byTable[r.relname] = row;
    combinedBytes += row.totalBytes;
  }
  return { byTable, combinedBytes };
}

try {
  await assertConnectedDatabaseIsTest(pool);
  const client = await pool.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client.query(`CREATE SCHEMA ${SCHEMA}`);
    await client.query(`
      CREATE TABLE ${SCHEMA}.balls (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        match_id text NOT NULL,
        match_cycle_id uuid NOT NULL,
        innings_id uuid NOT NULL,
        seq bigint NOT NULL,
        over_number integer NOT NULL,
        delivery_index integer NOT NULL,
        legal_ball_count integer NOT NULL,
        striker_id uuid NOT NULL,
        non_striker_id uuid NOT NULL,
        bowler_id uuid NOT NULL,
        batter_runs integer NOT NULL,
        extra_runs integer NOT NULL,
        extra_type text NOT NULL,
        total_runs integer NOT NULL,
        is_wicket boolean NOT NULL,
        wicket_type text,
        dismissed_player_id uuid,
        is_legal_delivery boolean NOT NULL,
        secondary_extra_type text NOT NULL DEFAULT 'none',
        secondary_extra_runs integer NOT NULL DEFAULT 0,
        completed_runs integer,
        boundary_type text NOT NULL DEFAULT 'none',
        batters_crossed boolean NOT NULL DEFAULT false,
        free_hit_delivery boolean NOT NULL DEFAULT false,
        next_batter_id uuid,
        bowled_at timestamptz NOT NULL DEFAULT NOW(),
        UNIQUE (match_id, seq),
        UNIQUE (innings_id, over_number, delivery_index)
      );
      CREATE INDEX idx_balls_match_seq ON ${SCHEMA}.balls (match_id, seq);
      CREATE INDEX idx_balls_innings_order ON ${SCHEMA}.balls (innings_id, over_number, delivery_index);
      CREATE INDEX idx_balls_cycle_seq ON ${SCHEMA}.balls (match_cycle_id, seq);

      CREATE TABLE ${SCHEMA}.ball_commentary (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ball_id uuid NOT NULL UNIQUE REFERENCES ${SCHEMA}.balls(id) ON DELETE CASCADE,
        status text NOT NULL,
        source text NOT NULL,
        commentary_text text,
        model_name text,
        error_code text,
        updated_at timestamptz NOT NULL DEFAULT NOW()
      );
      CREATE INDEX idx_commentary_pending ON ${SCHEMA}.ball_commentary (status, updated_at) WHERE status = 'pending';
    `);

    const cycleId = '11111111-1111-4111-8111-111111111111';
    const innId = '22222222-2222-4222-8222-222222222222';
    const p1 = '33333333-3333-4333-8333-333333333331';
    const p2 = '33333333-3333-4333-8333-333333333332';
    const b1 = '44444444-4444-4444-8444-444444444441';

    await client.query(
      `WITH gen AS (
         SELECT generate_series(1, $1) AS s
       ),
       ins_b AS (
         INSERT INTO ${SCHEMA}.balls (
           match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
           legal_ball_count, striker_id, non_striker_id, bowler_id,
           batter_runs, extra_runs, extra_type, total_runs, is_wicket, is_legal_delivery
         )
         SELECT 'demo', $2::uuid, $3::uuid, s, (s - 1) / 6, ((s - 1) % 6) + 1,
                ((s - 1) % 6) + 1, $4::uuid, $5::uuid, $6::uuid,
                (s % 5), 0, 'none', (s % 5), (s % 25 = 0), true
         FROM gen
         RETURNING id, seq
       )
       INSERT INTO ${SCHEMA}.ball_commentary (ball_id, status, source, commentary_text, model_name, error_code)
       SELECT id, 'generated', 'ai',
              'Rohan Kulkarni pushes a quick single off Yashwant Kumar.',
              'cloudflare:@cf/ibm-granite/granite-4.0-h-micro',
              NULL
       FROM ins_b`,
      [SAMPLE_ROWS, cycleId, innId, p1, p2, b1],
    );
    await client.query(`ANALYZE ${SCHEMA}.balls`);
    await client.query(`ANALYZE ${SCHEMA}.ball_commentary`);

    const before = await measureSizes(client);

    // Capture BEFORE query plans (seq range & innings delivery ordering)
    const beforeMatchSeqPlan = await client.query(
      `EXPLAIN (FORMAT JSON) SELECT seq FROM ${SCHEMA}.balls WHERE match_id = 'demo' AND seq > 100 ORDER BY seq ASC LIMIT 50`,
    );
    const beforeInningsOrderPlan = await client.query(
      `EXPLAIN (FORMAT JSON) SELECT seq FROM ${SCHEMA}.balls WHERE innings_id = $1 ORDER BY over_number ASC, delivery_index ASC`,
      [innId],
    );
    const beforeMatchSeqText = JSON.stringify(beforeMatchSeqPlan.rows[0]);
    const beforeInningsOrderText = JSON.stringify(beforeInningsOrderPlan.rows[0]);

    // Check duplicate index equivalence in pg_indexes
    const dupDefRes = await client.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = 'balls' ORDER BY indexname`,
      [SCHEMA],
    );

    // Measure after dropping exact duplicate indexes (003_drop_duplicate_ball_indexes.sql.proposed)
    await client.query(`DROP INDEX IF EXISTS ${SCHEMA}.idx_balls_match_seq`);
    await client.query(`DROP INDEX IF EXISTS ${SCHEMA}.idx_balls_innings_order`);
    await client.query(`ANALYZE ${SCHEMA}.balls`);

    const after = await measureSizes(client);

    // Check AFTER query plans still use equivalent UNIQUE constraint indexes
    const planRes = await client.query(
      `EXPLAIN (FORMAT JSON) SELECT seq FROM ${SCHEMA}.balls WHERE match_id = 'demo' AND seq > 100 ORDER BY seq ASC LIMIT 50`,
    );
    const planInningsRes = await client.query(
      `EXPLAIN (FORMAT JSON) SELECT seq FROM ${SCHEMA}.balls WHERE innings_id = $1 ORDER BY over_number ASC, delivery_index ASC`,
      [innId],
    );
    const planText = JSON.stringify(planRes.rows[0]);
    const planInningsText = JSON.stringify(planInningsRes.rows[0]);

    // Verify rollback SQL restores both duplicate indexes cleanly in the isolated schema
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON ${SCHEMA}.balls (match_id, seq)`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_balls_innings_order ON ${SCHEMA}.balls (innings_id, over_number, delivery_index)`,
    );
    const restoredIdxRes = await client.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'balls' AND indexname IN ('idx_balls_match_seq', 'idx_balls_innings_order') ORDER BY indexname`,
      [SCHEMA],
    );
    const rollbackRestoredIndexes = restoredIdxRes.rows.map((r) => r.indexname);
    const extractNode = (j) => {
      try {
        const p = j?.['QUERY PLAN']?.[0]?.Plan;
        return { nodeType: p?.['Node Type'] ?? null, indexName: p?.['Index Name'] ?? null };
      } catch {
        return { nodeType: null, indexName: null };
      }
    };

    const perDayBeforeBytes = before.combinedBytes * SCALE;
    const perDayAfterBytes = after.combinedBytes * SCALE;
    const savedPct = Number(
      (((perDayBeforeBytes - perDayAfterBytes) * 100) / perDayBeforeBytes).toFixed(2),
    );
    const proj = (bytesPerDay) => ({
      day1MB: Number((bytesPerDay / 1_048_576).toFixed(2)),
      day7MB: Number(((bytesPerDay * 7) / 1_048_576).toFixed(2)),
      day30MB: Number(((bytesPerDay * 30) / 1_048_576).toFixed(2)),
      day60MB: Number(((bytesPerDay * 60) / 1_048_576).toFixed(2)),
      daysTo500MB: Number((SUPABASE_FREE_LIMIT_BYTES / bytesPerDay).toFixed(1)),
    });

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          isolatedSchema: SCHEMA,
          sampleRows: SAMPLE_ROWS,
          dailyDeliveriesTarget: SAMPLE_ROWS * SCALE,
          scopeIncluded: [
            'balls heap',
            'balls indexes',
            'ball_commentary heap',
            'ball_commentary indexes',
          ],
          scopeExcluded: [
            'match_cycles (~144 rows/day)',
            'innings (~288 rows/day)',
            'innings_summaries (~288 rows/day)',
            'predictions (fan-activity dependent)',
            'chat_messages (fan-activity dependent)',
            'users & push_subscriptions',
            'PostgreSQL WAL, bloat & autovacuum overhead',
          ],
          indexDefinitionsBefore: dupDefRes.rows.map((r) => ({
            indexname: r.indexname,
            indexdef: r.indexdef.replaceAll(`${SCHEMA}.`, ''),
          })),
          beforeDropDuplicates: {
            ...before,
            projectedDailyBytes: perDayBeforeBytes,
            growth: proj(perDayBeforeBytes),
            queryPlans: {
              matchSeq: extractNode(beforeMatchSeqPlan.rows[0]),
              inningsOrder: extractNode(beforeInningsOrderPlan.rows[0]),
            },
          },
          afterDropDuplicates: {
            ...after,
            projectedDailyBytes: perDayAfterBytes,
            growth: proj(perDayAfterBytes),
            queryPlans: {
              matchSeq: extractNode(planRes.rows[0]),
              inningsOrder: extractNode(planInningsRes.rows[0]),
            },
          },
          storageSavedPct: savedPct,
          queryPlanUsesUniqueIndex: planText.includes('balls_match_id_seq_key'),
          inningsPlanUsesUniqueIndex: planInningsText.includes(
            'balls_innings_id_over_number_delivery_index_key',
          ),
          beforeMatchSeqPlanIndexUsed: beforeMatchSeqText.includes('idx_balls_match_seq')
            ? 'idx_balls_match_seq'
            : beforeMatchSeqText.includes('balls_match_id_seq_key')
              ? 'balls_match_id_seq_key'
              : 'other',
          beforeInningsPlanIndexUsed: beforeInningsOrderText.includes('idx_balls_innings_order')
            ? 'idx_balls_innings_order'
            : beforeInningsOrderText.includes('balls_innings_id_over_number_delivery_index_key')
              ? 'balls_innings_id_over_number_delivery_index_key'
              : 'other',
          rollbackVerified:
            rollbackRestoredIndexes.length === 2 &&
            rollbackRestoredIndexes.includes('idx_balls_match_seq') &&
            rollbackRestoredIndexes.includes('idx_balls_innings_order'),
          rollbackRestoredIndexes,
        },
        null,
        2,
      ),
    );
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => undefined);
    client.release();
  }
} finally {
  await pool.end();
}
