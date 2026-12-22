import pg from 'pg';

const pool = new pg.Pool({
  connectionString:
    'postgresql://krikbuzz_test:krikbuzz_local_test_pw_only@127.0.0.1:55432/krikbuzz_test',
});

try {
  const idx = await pool.query(
    `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'balls' ORDER BY indexname`,
  );
  const sz = await pool.query(
    `SELECT relname,
            pg_total_relation_size(relid) AS total_bytes,
            pg_relation_size(relid) AS heap_bytes,
            pg_indexes_size(relid) AS index_bytes,
            n_live_tup
     FROM pg_stat_user_tables
     WHERE relname IN ('balls', 'ball_commentary', 'predictions', 'chat_messages', 'matches')
     ORDER BY relname`,
  );
  const plan = await pool.query(
    `EXPLAIN SELECT seq FROM balls WHERE match_id = 'demo' AND seq > 0 AND seq <= 100 ORDER BY seq ASC LIMIT 50`,
  );
  console.log(
    JSON.stringify(
      {
        ballIndexes: idx.rows.map((r) => ({ name: r.indexname, def: r.indexdef })),
        sizes: sz.rows,
        explainPlan: plan.rows.map((r) => r['QUERY PLAN']),
      },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
