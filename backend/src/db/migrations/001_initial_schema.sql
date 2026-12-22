-- Krikbuzz Live — Initial Normalized Relational Schema (Phase 2.1)
-- Safe for both Supabase PostgreSQL (Mumbai Pooler) and plain CI PostgreSQL.

-- 1. Migration tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users (case-insensitive unique email, strict role CHECK)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  email TEXT NOT NULL CHECK (char_length(trim(email)) BETWEEN 3 AND 254),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

-- 3. Teams
CREATE TABLE IF NOT EXISTS teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  short_code TEXT NOT NULL UNIQUE CHECK (char_length(short_code) BETWEEN 2 AND 10),
  name TEXT NOT NULL UNIQUE,
  primary_color TEXT NOT NULL DEFAULT '#10b981',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Players
CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('batter', 'bowler', 'all_rounder', 'wicket_keeper')),
  jersey_number INT NOT NULL CHECK (jersey_number BETWEEN 0 AND 999),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, jersey_number),
  UNIQUE (team_id, name)
);

-- 5. Matches (public ID 'demo' stays constant forever; last_seq never resets)
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY CHECK (char_length(trim(id)) BETWEEN 1 AND 64),
  title TEXT NOT NULL,
  home_team_id UUID NOT NULL REFERENCES teams (id) ON DELETE RESTRICT,
  away_team_id UUID NOT NULL REFERENCES teams (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('scheduled', 'live', 'completed')),
  overs_per_innings INT NOT NULL DEFAULT 20 CHECK (overs_per_innings BETWEEN 1 AND 50),
  last_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  current_cycle_id UUID,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (home_team_id <> away_team_id)
);

-- 6. Match cycles (isolates repeated loops of public match 'demo')
CREATE TABLE IF NOT EXISTS match_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  cycle_number INT NOT NULL CHECK (cycle_number > 0),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'completed')),
  winner_team_id UUID REFERENCES teams (id) ON DELETE RESTRICT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE (match_id, cycle_number)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_matches_current_cycle'
  ) THEN
    ALTER TABLE matches
      ADD CONSTRAINT fk_matches_current_cycle
      FOREIGN KEY (current_cycle_id) REFERENCES match_cycles (id) ON DELETE SET NULL;
  END IF;
END $$;

-- 7. Innings
CREATE TABLE IF NOT EXISTS innings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_cycle_id UUID NOT NULL REFERENCES match_cycles (id) ON DELETE CASCADE,
  innings_number INT NOT NULL CHECK (innings_number IN (1, 2)),
  batting_team_id UUID NOT NULL REFERENCES teams (id) ON DELETE RESTRICT,
  bowling_team_id UUID NOT NULL REFERENCES teams (id) ON DELETE RESTRICT,
  total_runs INT NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
  wickets INT NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls INT NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
  target_runs INT CHECK (target_runs IS NULL OR target_runs > 0),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('pending', 'live', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_cycle_id, innings_number),
  CHECK (batting_team_id <> bowling_team_id)
);

-- 8. Immutable sequenced deliveries (balls)
-- delivery_index increments on EVERY delivery (including wides/no-balls),
-- allowing consecutive illegal deliveries in the same over without collision.
CREATE TABLE IF NOT EXISTS balls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  match_cycle_id UUID NOT NULL REFERENCES match_cycles (id) ON DELETE CASCADE,
  innings_id UUID NOT NULL REFERENCES innings (id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq > 0),
  over_number INT NOT NULL CHECK (over_number >= 0),
  delivery_index INT NOT NULL CHECK (delivery_index > 0),
  legal_ball_count INT NOT NULL CHECK (legal_ball_count BETWEEN 0 AND 6),
  striker_id UUID NOT NULL REFERENCES players (id) ON DELETE RESTRICT,
  non_striker_id UUID NOT NULL REFERENCES players (id) ON DELETE RESTRICT,
  bowler_id UUID NOT NULL REFERENCES players (id) ON DELETE RESTRICT,
  batter_runs INT NOT NULL DEFAULT 0 CHECK (batter_runs BETWEEN 0 AND 6),
  extra_runs INT NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  extra_type TEXT NOT NULL DEFAULT 'none' CHECK (extra_type IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')),
  total_runs INT NOT NULL CHECK (total_runs = batter_runs + extra_runs AND total_runs >= 0),
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT CHECK (
    wicket_type IS NULL OR wicket_type IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')
  ),
  dismissed_player_id UUID REFERENCES players (id) ON DELETE RESTRICT,
  is_legal_delivery BOOLEAN NOT NULL,
  bowled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq),
  UNIQUE (innings_id, over_number, delivery_index),
  CHECK (striker_id <> non_striker_id),
  CHECK (
    (extra_type IN ('wide', 'no_ball') AND is_legal_delivery = FALSE) OR
    (extra_type IN ('none', 'bye', 'leg_bye') AND is_legal_delivery = TRUE)
  ),
  CHECK (
    (is_wicket = FALSE AND wicket_type IS NULL AND dismissed_player_id IS NULL) OR
    (is_wicket = TRUE AND wicket_type IS NOT NULL AND dismissed_player_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
CREATE INDEX IF NOT EXISTS idx_balls_innings_order ON balls (innings_id, over_number, delivery_index);

-- 9. Predictions (scoped by match_cycle_id so repeated 'demo' loops never collide)
CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  match_cycle_id UUID NOT NULL REFERENCES match_cycles (id) ON DELETE CASCADE,
  innings_number INT NOT NULL CHECK (innings_number IN (1, 2)),
  over_number INT NOT NULL CHECK (over_number >= 0),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'locked', 'settled')),
  actual_runs INT CHECK (actual_runs IS NULL OR actual_runs >= 0),
  awarded_points INT CHECK (awarded_points IS NULL OR awarded_points IN (0, 3, 10)),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, match_cycle_id, innings_number, over_number),
  CHECK (
    (status <> 'settled' AND awarded_points IS NULL) OR
    (status = 'settled' AND awarded_points IS NOT NULL AND actual_runs IS NOT NULL AND settled_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_predictions_leaderboard
  ON predictions (match_id, user_id, awarded_points)
  WHERE status = 'settled';

CREATE INDEX IF NOT EXISTS idx_predictions_user_history
  ON predictions (user_id, created_at DESC);

-- 10. Chat messages
CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 500),
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('approved', 'rejected', 'flagged')),
  moderation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_history
  ON chat_messages (match_id, created_at DESC)
  WHERE moderation_status = 'approved';

-- 11. Async AI commentary (clear provenance, never blocks ball persistence)
CREATE TABLE IF NOT EXISTS ball_commentary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ball_id UUID NOT NULL UNIQUE REFERENCES balls (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'generated', 'failed', 'fallback')),
  source TEXT NOT NULL DEFAULT 'none' CHECK (source IN ('none', 'ai', 'fallback')),
  commentary_text TEXT,
  model_name TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. AI Innings summaries (G2: exactly 3 grounded highlights)
CREATE TABLE IF NOT EXISTS innings_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  innings_id UUID NOT NULL UNIQUE REFERENCES innings (id) ON DELETE CASCADE,
  summary_text TEXT NOT NULL,
  highlights JSONB NOT NULL CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3),
  source TEXT NOT NULL CHECK (source IN ('ai', 'fallback')),
  model_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Web Push subscriptions (Bonus B2)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Row Level Security (RLS) & least-privilege lockdown
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'schema_migrations',
    'users',
    'teams',
    'players',
    'matches',
    'match_cycles',
    'innings',
    'balls',
    'predictions',
    'chat_messages',
    'ball_commentary',
    'innings_summaries',
    'push_subscriptions'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', tbl);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', tbl);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM authenticated', tbl);
    END IF;
  END LOOP;
END $$;
