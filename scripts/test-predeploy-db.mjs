import assert from 'node:assert/strict';
import pg from 'pg';
import { createScorecardRepository } from '../backend/dist/repositories/scorecard.repository.js';
import { createSnapshotRepository } from '../backend/dist/repositories/snapshot.repository.js';
import { createAskService } from '../backend/dist/services/ai/ask.service.js';
import { createDemoSimulatorRunner } from '../backend/dist/services/demo-simulator-runner.js';

const { Pool } = pg;
const DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://krikbuzz_test:krikbuzz_local_test_pw_only@127.0.0.1:55432/krikbuzz_test';
const parsed = new URL(DB_URL);
if (
  !new Set(['127.0.0.1', 'localhost', '::1']).has(parsed.hostname) ||
  (parsed.port || '5432') !== '55432' ||
  parsed.pathname.replace(/^\//, '') !== 'krikbuzz_test'
) {
  throw new Error('SAFETY GUARD ABORT: Only loopback:55432/krikbuzz_test is allowed.');
}

const pool = new Pool({ connectionString: DB_URL, max: 12 });
const scorecardRepo = createScorecardRepository(pool);
const snapshotRepo = createSnapshotRepository(pool);
const askService = createAskService({ pool, provider: null });
const runTick = createDemoSimulatorRunner(pool);

try {
  // Ensure baseline deliveries exist in krikbuzz_test
  for (let i = 0; i < 6; i++) {
    await runTick('demo', { force: true, nextIntervalMs: 2500 });
  }

  // Record a pinned historical moment from the current cycle/innings before driving rollovers
  const initialSc = await scorecardRepo.getConsistentScorecard('demo');
  assert.ok(initialSc && initialSc.lastSeq >= 1, 'Expected committed demo deliveries');
  const pinnedSeq = initialSc.lastSeq;
  const pinnedCycleId = initialSc.cycleId;
  const pinnedSnapBefore = await snapshotRepo.getSnapshotAtSeq('demo', pinnedSeq);
  const pinnedScoreAskBefore = await askService.answerQuestion('demo', 'What is the score?', {
    asOfSeq: pinnedSeq,
  });
  const pinnedTopAskBefore = await askService.answerQuestion('demo', 'Who is the top scorer?', {
    asOfSeq: pinnedSeq,
  });

  // 1. Defect 3: Hammer concurrent REPEATABLE READ scorecard reads alongside active simulator writes
  let tornReads = 0;
  let readsChecked = 0;
  let writerDone = false;
  const startCycleId = pinnedCycleId;

  const writer = (async () => {
    for (let i = 0; i < 15; i++) {
      await runTick('demo', { force: true, nextIntervalMs: 2500 });
      await new Promise((r) => setTimeout(r, 15));
    }
    writerDone = true;
  })();

  const reader = (async () => {
    while (!writerDone || readsChecked < 30) {
      const sc = await scorecardRepo.getConsistentScorecard('demo');
      assert.ok(sc, 'Scorecard unexpectedly null');
      readsChecked += 1;

      const activeInn =
        sc.innings.find((i) => i.inningsNumber === sc.inningsNumber) ??
        sc.innings[sc.innings.length - 1];
      if (!activeInn) continue;

      const maxRecentSeq =
        sc.recentBalls.length > 0 ? Math.max(...sc.recentBalls.map((b) => b.seq)) : 0;

      const headerMatchesInnings =
        sc.totalRuns === activeInn.totalRuns &&
        sc.wickets === activeInn.wickets &&
        sc.legalBalls === activeInn.legalBalls &&
        sc.overs === activeInn.overs;
      const recentMatchesWatermark = maxRecentSeq <= sc.lastSeq;
      const reconciliationOk = activeInn.reconciliation.matchesTotal;

      if (!headerMatchesInnings || !recentMatchesWatermark || !reconciliationOk) {
        tornReads += 1;
      }
      if (readsChecked >= 60) break;
    }
  })();

  await Promise.all([writer, reader]);
  assert.equal(
    tornReads,
    0,
    `Detected ${tornReads} torn scorecard snapshots under concurrent writes`,
  );

  // 2. Drive forward until BOTH an innings change AND a full match-cycle rollover occur (bounded cap)
  let sawInningsChange = false;
  let sawCycleRollover = false;
  for (let i = 0; i < 320; i++) {
    await runTick('demo', { force: true, nextIntervalMs: 2500 });
    if (i % 15 === 0) {
      const checkSc = await scorecardRepo.getConsistentScorecard('demo');
      if (checkSc?.inningsNumber === 2) sawInningsChange = true;
      if (checkSc && checkSc.cycleId !== startCycleId) {
        sawCycleRollover = true;
        break;
      }
    }
  }

  // Re-verify pinned historical snapshot & Ask answers AFTER innings + cycle rollover
  const afterSc = await scorecardRepo.getConsistentScorecard('demo');
  const pinnedSnapAfter = await snapshotRepo.getSnapshotAtSeq('demo', pinnedSeq);
  const pinnedScoreAskAfter = await askService.answerQuestion('demo', 'What is the score?', {
    asOfSeq: pinnedSeq,
  });
  const pinnedTopAskAfter = await askService.answerQuestion('demo', 'Who is the top scorer?', {
    asOfSeq: pinnedSeq,
  });

  assert.equal(pinnedSnapAfter.cycleId, pinnedSnapBefore.cycleId);
  assert.equal(pinnedSnapAfter.totalRuns, pinnedSnapBefore.totalRuns);
  assert.equal(pinnedSnapAfter.wickets, pinnedSnapBefore.wickets);
  assert.equal(pinnedSnapAfter.overs, pinnedSnapBefore.overs);
  assert.equal(pinnedScoreAskAfter.answer, pinnedScoreAskBefore.answer);
  assert.equal(pinnedTopAskAfter.answer, pinnedTopAskBefore.answer);
  assert.equal(pinnedScoreAskAfter.evidence.verifiedThroughSeq, pinnedSeq);
  assert.equal(pinnedTopAskAfter.evidence.verifiedThroughSeq, pinnedSeq);
  assert.ok(afterSc && afterSc.lastSeq > pinnedSeq, 'Expected live seq to advance');

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        scorecardConsistency: {
          readsChecked,
          tornReads,
        },
        timeMachineRolloverInvariance: {
          pinnedSeq,
          pinnedScore: `${pinnedSnapBefore.totalRuns}/${pinnedSnapBefore.wickets}`,
          liveSeqAfter: afterSc.lastSeq,
          sawInningsChange,
          sawCycleRollover,
          isCurrentCycleNow: pinnedSnapAfter.isCurrentCycle,
          snapshotIdentical: true,
          askScoreAnswerIdentical: true,
          askTopScorerAnswerIdentical: true,
        },
      },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
