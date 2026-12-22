# Phase 2.1 Verification Report — Database Architecture, Security & Persistence

**Date (IST):** 2026-12-22
**Status:** Foundation closed (0 vulnerabilities) & database layer implemented; **live Supabase migration/seed pending manual `backend/.env` setup** (not committed/pushed).

---

## 1. Status Matrix

| Item | Status | Actual Evidence |
| --- | --- | --- |
| Full `npm audit` (dev + prod) | **PASSED** | `found 0 vulnerabilities` (`AUDIT_ALL_EXIT=0`) after upgrading `vitest` → `^5.1.2` and `jsdom` → `^29.1.1` (and keeping `zod` → `4.6.7`) |
| `npm audit --omit=dev` | **PASSED** | `found 0 vulnerabilities` (`AUDIT_PROD_EXIT=0`) |
| `EADDRINUSE` server startup handling | **PASSED** | Logs clear message and exits with code `1` without switching ports or killing unrelated processes |
| TypeScript strict typecheck | **PASSED** | `TYPECHECK_EXIT=0` (`shared`, `backend`, `frontend`) |
| ESLint & Prettier | **PASSED** | `LINT_EXIT=0`, `FORMAT_EXIT=0` |
| Unit & contract tests | **PASSED** | **30/30 passed** (`shared`: 4, `backend`: 21, `frontend`: 5; `TEST_EXIT=0`) |
| Production build | **PASSED** | `BUILD_EXIT=0` (`shared/dist`, `backend/dist`, `frontend/dist`) |
| Playwright Chromium E2E | **PASSED** | **3/3 passed** (4.7s, `PW_EXIT=0`) |
| Supabase CA certificate file | **PASSED** | `backend/certs/prod-ca-2021.crt` present (1,367 bytes, gitignored) |
| `backend/.env` local file | **PENDING MANUAL ACTION** | Not created yet; needs rotated Supabase `DATABASE_URL` and `SUPABASE_CA_CERT_PATH=./certs/prod-ca-2021.crt` |
| Live Supabase migration & seed execution | **PENDING MANUAL ACTION** | Blocked on `backend/.env` setup |
| Live PostgreSQL integration tests | **NOT IMPLEMENTED / PENDING** | Unit & SQL-contract tests pass; live DB test execution awaits local/CI PostgreSQL URL |
| Auth routes, simulator, WS, Gemini AI | **NOT IMPLEMENTED** | Intentionally deferred to Phases 2.2–5 |

---

## 2. Database Architecture & Schema Summary

Implemented in [001_initial_schema.sql](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/db/migrations/001_initial_schema.sql) with **13 normalized tables**:

1. `schema_migrations` — tracks applied SQL filename, SHA-256 checksum, `applied_at`
2. `users` — UUID PK, case-insensitive unique `LOWER(email)` index, `role CHECK ('fan','admin')` default `'fan'`
3. `teams` — UUID PK, unique `short_code`, `name`
4. `players` — UUID PK, `team_id` FK, `role` CHECK, unique `(team_id, jersey_number)` & `(team_id, name)`
5. `matches` — TEXT PK (preserves public ID `'demo'`), `last_seq BIGINT` monotonic counter, `current_cycle_id` FK
6. `match_cycles` — UUID PK, `UNIQUE (match_id, cycle_number)` isolates repeated `'demo'` loops
7. `innings` — UUID PK, `UNIQUE (match_cycle_id, innings_number)`, runs/wickets/legal_balls/target
8. `balls` — immutable sequenced deliveries; `UNIQUE (match_id, seq)` + `UNIQUE (innings_id, over_number, delivery_index)` (supports consecutive wides/no-balls without collisions); strict CHECKs tying `extra_type` to `is_legal_delivery` and `is_wicket` to `wicket_type`/`dismissed_player_id`
9. `predictions` — scoped by `match_cycle_id`; `UNIQUE (user_id, match_cycle_id, innings_number, over_number)`; `bucket CHECK ('0-5','6-10','11+')`; `awarded_points CHECK (0, 3, 10)`; prevents double scoring
10. `chat_messages` — match/user FKs, content length CHECK, moderation status/reason
11. `ball_commentary` — 1:1 with `balls`, statuses `pending|generated|failed|fallback`, provenance `none|ai|fallback`
12. `innings_summaries` — 1:1 with `innings`, JSONB `highlights` CHECK length `= 3`
13. `push_subscriptions` — user FK, unique Web Push `endpoint`, `p256dh`, `auth`

### Security & RLS
- Row Level Security (`ENABLE ROW LEVEL SECURITY`) enabled on **all 13 tables**.
- `REVOKE ALL ON TABLE ... FROM PUBLIC` (plus `anon` and `authenticated` when those roles exist on Supabase).
- **Important limitation:** If the backend connects via a privileged database role (e.g., Supabase `postgres`), that role bypasses RLS. Therefore, application-layer JWT RBAC and parameterized queries remain mandatory defense-in-depth layers.

---

## 3. Manual Actions Required (Before Running Migrations)

1. Create `backend/.env` locally from `backend/.env.example` (never commit it).
2. Set `DATABASE_URL` to your **rotated** Supabase Shared Session Pooler URL (port `5432`).
3. Confirm `SUPABASE_CA_CERT_PATH=./certs/prod-ca-2021.crt` (file already exists).
4. Once `backend/.env` is configured, run:
   ```powershell
   npm run build -w @krikbuzz/backend
   npm run db:migrate -w @krikbuzz/backend
   npm run db:seed -w @krikbuzz/backend
   ```
   *(Run `db:migrate` and `db:seed` a second time to verify idempotency on live Supabase.)*

---

## 4. Recommended Logical Commits (Do NOT run without approval)
1. `feat: scaffold TypeScript monorepo, Express API and React application`
2. `fix: harden validation, dependency security and browser verification`
3. `feat: add PostgreSQL pool, migrations, RLS schema, seed and readiness check`
