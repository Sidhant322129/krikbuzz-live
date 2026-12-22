# Over Predictions, Transactional Settlement & Live Leaderboard (M4)

This guide explains how Krikbuzz Live implements race-free over predictions, idempotent settlement, and real-time leaderboards in plain, interview-ready terms.

## 1. Over Numbering Convention

- **Engine, Database & API:** Zero-based `overNumber` (`0` = first over of the innings, `1` = second over, etc.).
- **UI Display:** Human-readable `overNumber + 1` (e.g., `Over 1` maps to API `over: 0`).
- Keeping a single canonical zero-based representation across the engine, DB, and REST/WS contracts prevents off-by-one bugs.

## 2. Prediction Lifecycle

1. **`pending`** — Created via `POST /api/matches/:id/predictions` with `{ innings, over, bucket }`. Allowed only for the **next eligible unstarted over** (`currentOver.deliveryEvents === 0 ? currentOver.overNumber : currentOver.overNumber + 1`).
2. **`locked`** — Immediately transitioned inside the simulator's PostgreSQL transaction when the scoring engine emits `OVER_STARTED` (including when the first delivery is a **wide** or **no-ball**).
3. **`settled`** — Immediately scored inside the simulator's PostgreSQL transaction when `OVER_COMPLETED` fires (or mid-over when `INNINGS_COMPLETED` ends an innings early due to chase or all-out).

## 3. Race-Condition Prevention (`SELECT ... FOR UPDATE`)

Both the prediction submission endpoint (`createPrediction`) and the autonomous simulator (`runTick`) execute inside PostgreSQL transactions that acquire the **exact same row lock**:

```sql
SELECT id, status, overs_per_innings, current_cycle_id, current_state
FROM matches
WHERE id = $1
FOR UPDATE;
```

- Because PostgreSQL serializes transactions holding `FOR UPDATE` on the same `matches` row, a prediction submission and the first delivery of an over **can never interleave**.
- Either the prediction commits *before* the first delivery (and gets locked immediately when ball 1 runs), or ball 1 commits *first* (and the prediction sees `deliveryEvents > 0` and returns `409 Conflict`).
- No frontend countdown timers or in-memory mutexes are trusted for correctness.

## 4. Database Uniqueness & Error Handling

The `predictions` table enforces:

```sql
UNIQUE (user_id, match_cycle_id, innings_number, over_number)
```

If a single fan fires 20 simultaneous requests for the same over, PostgreSQL accepts at most 1 row and rejects the other 19 with error code `23505`, which the repository maps cleanly to `HTTP 409 Conflict` (`DUPLICATE_PREDICTION`).

## 5. Idempotent Set-Based Settlement

Settlement runs as a **single SQL `UPDATE`** for the entire over (never one query per fan):

```sql
UPDATE predictions p
SET status = 'settled',
    actual_runs = $4,
    awarded_points = CASE ... END,
    settled_at = NOW(),
    updated_at = NOW()
WHERE p.match_cycle_id = $1
  AND p.innings_number = $2
  AND p.over_number = $3
  AND p.status IN ('pending', 'locked');
```

- **Scoring:** Exact bucket = `10`, adjacent bucket = `3`, otherwise = `0`.
- **Extras:** `actualRuns` includes bat runs, wides, no-balls, byes, and leg-byes.
- **Idempotency:** Because of `AND p.status IN ('pending', 'locked')`, retrying settlement on an already-settled over updates `0` rows and never double-awards points.
- **Cycle rollover safety:** Settlement runs strictly against the original `cycleId` *before* `current_cycle_id` rolls over to the next loop of `demo`.

### Policy for Incomplete Overs & Unstarted Overs

- **Mid-over innings end (early chase / all-out):** Any prediction for the in-progress over settles against the actual runs scored in that over (including extras), flagged with `isPartialOver: true` on the `over_settled` WebSocket event. This prevents predictions from being stuck forever in `locked` status.
- **Overs that never begin:** Because predictions are restricted to the immediate next eligible over, overs further ahead cannot be predicted. Any hypothetical orphaned `pending` row is excluded from leaderboard totals.

## 6. Leaderboard Ranking & Privacy

- Endpoint: `GET /api/matches/:id/leaderboard` (public, guests included).
- Returns: `rank`, `displayName`, `totalPoints`, `settledPredictions`, `exactPredictions`, `adjacentPredictions`, `accuracyPercentage`, `currentStreak`, `bestStreak`.
- **Deterministic tie-breaking:** `totalPoints DESC` → `exactPredictions DESC` → `accuracyPercentage DESC` → `bestStreak DESC` → `displayName ASC` → `userId ASC`.
- **Privacy:** Never exposes emails, password hashes, JWTs, or roles. Community prediction distributions are exposed **only after an over locks or settles**.

## 7. Real-Time WebSocket Events

Existing `ball` frames are untouched. Three typed non-ball events are broadcast post-commit to the match room without querying PostgreSQL per connected fan:

- `prediction_locked` — Includes `lockedCount` and community `distribution`.
- `over_settled` — Includes `actualRuns`, `actualBucket`, `settledCount`, `exactCount`, `adjacentCount`, `isPartialOver`.
- `leaderboard_updated` — Includes the freshly computed cycle leaderboard.

Non-ball events **never advance `conn.lastSentSeq`**, so ball sequence replay and gap recovery remain completely isolated.

## 8. Remaining Scaling Limitations

- Single-instance broadcaster (Redis Pub/Sub cross-instance fan-out is reserved for G1).
- Leaderboard query currently aggregates settled rows for the active cycle in memory inside `queryLeaderboardForCycle`; at very large scale (>50k settled predictions per cycle), replace with a pre-aggregated materialized table updated inside the settlement transaction.
- Unmocked multi-user PostgreSQL concurrency test (`20` parallel requests + wide/no-ball lock race + cycle rollover) should be executed against an isolated Docker PostgreSQL instance during staging verification.
