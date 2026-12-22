# Phase 3.1.4 Verification Report — Deadline Scheduling, Full Replay & Two-Instance Concurrency

**Date (IST):** 2026-12-22
**Status:** **PASSED** on live Supabase PostgreSQL (`db.rnratxstbyqnyraygjdn.supabase.co:5432`, strict TLS). Migration `003` was **not** applied; no deploy performed.

---

## 1. Fixes Implemented in Phase 3.1.4

1. **Deadline-aware simulator scheduling** ([simulator.service.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/services/simulator.service.ts), [demo-simulator-runner.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/services/demo-simulator-runner.ts)):
   - In-memory scheduler tracks monotonic `nextDeadlineMs` (`performance.now()`) and advances from the previous deadline (clamped `>= now + 50ms` so catch-up bursts never happen).
   - PostgreSQL advances `next_delivery_at` with `GREATEST(NOW() + INTERVAL '50 milliseconds', next_delivery_at + make_interval(secs => $4))`.
2. **Complete historical replay without 200-row cap** ([match.repository.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/repositories/match.repository.ts)):
   - `getBallsSince(matchId, sinceSeq)` now returns **every** delivery strictly after `sinceSeq` in ascending `seq` order when `limit` is omitted. Explicit `limit` (e.g. scorecard `recentBalls = 12`) is still honored.
3. **Deterministic recovery from invalid snapshots** ([demo-simulator-runner.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/services/demo-simulator-runner.ts)):
   - Added `recoverCycleStateFromBalls()`: when `matches.current_state` is missing or invalid, deterministically replays the current cycle's `balls` rows via `replayDeliveries(..., { requireContiguousSeq: true })` instead of resetting state.

---

## 2. Live Two-Instance Concurrency, Failover & Snapshot Recovery (Real Supabase)

Executed two independent `MatchSimulatorService` + `pg.Pool` instances concurrently against live Supabase (`SIMULATOR_INTERVAL_MS=2500`):

| Metric | Measured Result |
| --- | --- |
| Starting sequence | `38` |
| Total committed deliveries | **`9`** (`seq 39..47`) |
| Instance A wins / skipped | `1` committed / `5` skipped |
| Instance B wins / skipped | `8` committed / `1` skipped |
| Duplicate / missing sequences | **`0` / `0`** |
| **Avg interval (deadline-aware)** | **`2470.5 ms`** *(improved from `4013.3 ms` in Phase 3.1.3!)* |
| Avg DB transaction latency | `632.6 ms` |
| Stopped Instance A at `seq 44` → B continued? | **`true`** |
| Corrupted snapshot (`{"invalid":true}`) recovered? | **`true`** (`seq 48`, `phase: "in_progress"`) |

### Local Docker PostgreSQL Comparison Note
- Docker Desktop daemon (`npipe:////./pipe/dockerDesktopLinuxEngine`) was stopped during this session, so a local `postgres:16-alpine` comparison benchmark was **not executed** (honestly reported, not fabricated). All concurrency, failover, deadline-scheduling, and snapshot recovery results above ran against **real Supabase PostgreSQL**.

---

## 3. Regression Results
- `npm run typecheck`: exit **`0`**
- `npm run lint`: exit **`0`**
- `npm run format:check`: exit **`0`**
- `npm run test`: exit **`0`** — **61/61 passed** (`shared`: 17, `backend`: 39, `frontend`: 5)
- `npm run build`: exit **`0`**
