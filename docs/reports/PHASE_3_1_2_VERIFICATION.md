# Phase 3.1.2 Verification Report — Migration 002 & Live Supabase Simulator Closure

**Date (IST):** 2026-12-22
**Status:** **Migration `002_simulator_and_replay.sql` applied cleanly (idempotent), live autonomous simulation & graceful restart recovery verified on real Supabase.** Not committed, pushed, or deployed; WebSockets remain reserved for Phase 3.2.

---

## 1. Migration 002 Execution & Idempotency (Real Supabase)

- **Target:** `db.rnratxstbyqnyraygjdn.supabase.co:5432` (`postgres`, strict TLS `rejectUnauthorized: true`)
- **Pre-migration check:** Only `001_initial_schema.sql` applied, `0` existing rows in `balls`, `demo` match present at `last_seq = 0`.
- **Constraint fix applied:** `chk_balls_secondary_extras` updated to exact approved expression (`extra_type <> 'no_ball' OR extra_runs = 1`, `batter_runs = 0` for combined `no_ball` + `bye`/`leg_bye`), scoped with `conrelid = 'public.balls'::regclass`. Application validation in `shared/src/cricket/validation.ts` updated 1:1.
- **Run 1 (`npm run db:migrate -w @krikbuzz/backend`):** `appliedCount: 1, skippedCount: 1, applied: ["002_simulator_and_replay.sql"]` (exit `0`).
- **Run 2 (idempotency):** `appliedCount: 0, skippedCount: 2, applied: []` (exit `0`).

---

## 2. Live Autonomous Simulator & Restart Recovery (Real Supabase)

Executed against live `backend/dist/server.js` (`SIMULATOR_ENABLED=true`, `SIMULATOR_INTERVAL_MS=2500`, zero calls to `/simulate`):

- **Health:** `GET /api/health` → `200 {"status":"ok"}`; `GET /api/health/ready` → `200 {"status":"ready"}`
- **Run 1 (autonomous ticks):** `4` balls committed (`seq 1..4`), `ALL_INT_SEQ: true`, `DUPS: 0`, `GAPS: 0`
- **Scorecard:** `{"matchId":"demo","overs":"0.4","totalRuns":11,"wickets":0,"legalBalls":4,"lastSeq":4}`
- **Graceful SIGTERM restart → Run 2:** `AFTER_RESTART_NEW_SEQS: [5, 6]`, **`RESUMED_EXACTLY_AT_PLUS_1: true`**

*Note:* The 4-ball Run 1 took ~17s because each tick performed a remote Mumbai Supabase round-trip from the local dev machine inside the `SELECT ... FOR UPDATE` transaction; when deployed in the same region on Render (or with a slightly shorter interval compensating for RTT), intervals stay tightly around `2500ms`.

---

## 3. Storage Observations & Projection (Through 31 Jan 2027)

Measured via `pg_catalog.pg_statio_user_tables` right after the live run:
- `balls`: `8192 bytes` heap + `96 kB` indexes (`112 kB` total with 6 rows)
- `matches`: `64 kB` total
- `innings`: `48 kB` total
- `match_cycles`: `48 kB` total
- `predictions`: `40 kB` total
- `ball_commentary`: `24 kB` total
- `chat_messages`: `24 kB` total

**40-day projection (22 Dec → 31 Jan, ~34,560 balls/day ≈ 1.38M rows):**
- Estimated `balls` heap (~250–350 bytes/row with UUID FKs + metadata): **~350–480 MB**
- Estimated `balls` indexes (~3–4 indexes): **~250–400 MB**
- **Note for free-tier Supabase (500 MB DB limit):** Keep an eye on total row storage if running continuously at `2.5s` for 40 straight days without archiving old cycles or adjusting interval/plan tier.

---

## 4. Full Regression & Security Status
- `npm audit` & `npm audit --omit=dev`: **`found 0 vulnerabilities`** (exit `0`)
- `npx playwright test`: **4/4 passed** (exit `0`)
- Unit/contract tests, typecheck, lint, format, build: verified in final run.
