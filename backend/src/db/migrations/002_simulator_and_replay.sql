-- Phase 3.1.2 Approved Additive Migration
-- Extends existing Supabase schema for:
--   1. Lossless deterministic cricket scoring engine replay
--   2. Combined no-ball + bye / leg-bye extra attribution (MCC Laws)
--   3. Database-level simulator scheduling coordination (SELECT ... FOR UPDATE)
--   4. Persisted MatchState snapshot for fast restart recovery
--   5. Match cycle result archival across continuous 'demo' loops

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

-- 3. Lossless delivery fields on balls (aligned with @krikbuzz/shared DeliveryEventInput)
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

-- Enforce exact 1:1 MCC consistency with @krikbuzz/shared validation.ts
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_balls_secondary_extras'
      AND conrelid = 'public.balls'::regclass
  ) THEN
    ALTER TABLE balls
      ADD CONSTRAINT chk_balls_secondary_extras
      CHECK (
        (
          secondary_extra_type = 'none'
          AND secondary_extra_runs = 0
          AND (
            extra_type <> 'no_ball'
            OR extra_runs = 1
          )
        )
        OR
        (
          extra_type = 'no_ball'
          AND batter_runs = 0
          AND secondary_extra_type IN ('bye', 'leg_bye')
          AND secondary_extra_runs >= 1
          AND extra_runs = 1 + secondary_extra_runs
        )
      );
  END IF;
END $$;

-- 4. Indexes for simulator polling & single-cycle fast recovery
CREATE INDEX IF NOT EXISTS idx_matches_due_demo
  ON matches (next_delivery_at)
  WHERE status = 'live' AND is_demo = TRUE;

CREATE INDEX IF NOT EXISTS idx_balls_cycle_seq
  ON balls (match_cycle_id, seq);
