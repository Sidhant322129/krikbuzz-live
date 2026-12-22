# Phase 3.1.1 — Database Migration Approval Checkpoint

**Date (IST):** 2026-12-22
**Status:** Ready for your approval to apply migration **`002_simulator_and_replay.sql`**. Nothing has been applied to live Supabase, committed, pushed, or deployed. WebSockets remain reserved for Phase 3.2.

---

## 1. Implementation Status Matrix

| Component | Status | Evidence |
| --- | --- | --- |
| Scoring engine corrections (combined extras, `nextBatterId` roster/no-skip, `expectedStartSeq`, safe integers) | **PASSED** | `shared/src/cricket/tests/cricket.test.ts` (13/13 passed) |
| Autonomous `MatchSimulatorService` (no-overlap guard, latency compensation, exponential backoff, graceful `stop()`) | **PASSED** | [simulator.service.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/services/simulator.service.ts) + `simulator.test.ts` (3/3 passed) |
| `GET /api/matches`, `GET /api/matches/:id/balls?since=`, `GET /api/matches/:id/scorecard`, admin `POST /api/matches/:id/simulate` | **PASSED** | [match.routes.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/routes/match.routes.ts), `toSafeSeq()` integer conversion |
| Proposed migration `002_simulator_and_replay.sql.proposed` | **PENDING APPROVAL** | Additive, non-destructive; `001_initial_schema.sql` untouched |
| Full DB-locked tick wiring (`SELECT ... FOR UPDATE` + cycle rollover + `current_state` snapshot) | **PENDING MIGRATION APPROVAL** | Waiting to rename `.sql.proposed` → `.sql` and apply to Supabase |
| WebSocket `/ws` broadcaster | **NOT IMPLEMENTED** | Reserved for Phase 3.2 (`onCommitted` hook already ready) |

---

## 2. Complete Proposed SQL Migration (`002_simulator_and_replay.sql.proposed`)

```sql
-- 1. Simulator scheduling & fast restart snapshot on matches
ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS next_delivery_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS current_state JSONB;

-- 2. Result archival on match_cycles when a simulated match finishes
ALTER TABLE match_cycles
  ADD COLUMN IF NOT EXISTS result_type TEXT
    CHECK (result_type IS NULL OR result_type IN ('runs', 'wickets', 'tie')),
  ADD COLUMN IF NOT EXISTS result_margin INT
    CHECK (result_margin IS NULL OR result_margin >= 0),
  ADD COLUMN IF NOT EXISTS result_summary TEXT;

-- 3. Lossless delivery fields on balls
ALTER TABLE balls
  ADD COLUMN IF NOT EXISTS secondary_extra_type TEXT NOT NULL DEFAULT 'none'
    CHECK (secondary_extra_type IN ('none', 'bye', 'leg_bye')),
  ADD COLUMN IF NOT EXISTS secondary_extra_runs INT NOT NULL DEFAULT 0
    CHECK (secondary_extra_runs >= 0),
  ADD COLUMN IF NOT EXISTS completed_runs INT
    CHECK (completed_runs IS NULL OR completed_runs >= 0),
  ADD COLUMN IF NOT EXISTS boundary_type TEXT NOT NULL DEFAULT 'none'
    CHECK (boundary_type IN ('none', 'four', 'six')),
  ADD COLUMN IF NOT EXISTS batters_crossed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS free_hit_delivery BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS next_batter_id UUID REFERENCES players (id) ON DELETE RESTRICT;

-- Enforce consistency between secondary_extra_type and secondary_extra_runs
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_balls_secondary_extras'
  ) THEN
    ALTER TABLE balls
      ADD CONSTRAINT chk_balls_secondary_extras
      CHECK (
        (secondary_extra_type = 'none' AND secondary_extra_runs = 0) OR
        (extra_type = 'no_ball' AND secondary_extra_type IN ('bye', 'leg_bye') AND secondary_extra_runs >= 1 AND extra_runs = 1 + secondary_extra_runs)
      );
  END IF;
END $$;

-- 4. Indexes for simulator polling & single-cycle fast recovery
CREATE INDEX IF NOT EXISTS idx_matches_due_demo
  ON matches (next_delivery_at)
  WHERE status = 'live' AND is_demo = TRUE;

CREATE INDEX IF NOT EXISTS idx_balls_cycle_seq
  ON balls (match_cycle_id, seq);
```

### Column Rationale
- `matches.next_delivery_at`: Single database-level clock preventing two simulator instances from advancing `demo` faster than `2500ms`.
- `matches.current_state`: Persisted JSONB snapshot of `@krikbuzz/shared` `MatchState` for instant restart recovery without replaying weeks of historical matches.
- `match_cycles.result_{type,margin,summary}`: Preserves completed match results forever when `demo` rolls over to `cycle_number + 1`.
- `balls.secondary_extra_{type,runs}`: Separates `no_ball` penalty (`1`) from accompanying `bye`/`leg_bye` runs per MCC Laws.
- `balls.completed_runs`, `boundary_type`, `batters_crossed`, `free_hit_delivery`, `next_batter_id`: Guarantees bit-for-bit lossless replay of strike rotation, free hits, and explicit incoming batters.

### Risk & Recovery Plan
- **Risk:** Low. Every statement is purely additive with `IF NOT EXISTS` and safe defaults; no existing rows are modified destructively.
- **Recovery:** Because `migrate.ts` executes each file inside a PostgreSQL transaction, any failure rolls back automatically with zero partial schema changes.

---

## 3. Actual Verification Results
- `npm run typecheck`: exit **`0`**
- `npm run lint`: exit **`0`**
- `npm run format:check`: exit **`0`**
- `npm run test`: exit **`0`** — **61/61 passed** (`shared`: 17, `backend`: 39, `frontend`: 5)
- `npm run build`: exit **`0`**
- `npm audit` & `npm audit --omit=dev`: exit **`0`** (**`found 0 vulnerabilities`**)
