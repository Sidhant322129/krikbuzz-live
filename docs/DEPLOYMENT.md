# Deployment Guide — Single-Origin Render Web Service

## 1. Architecture
In production, **one Node.js 22+ web service** serves everything from a single HTTPS/WSS origin:
- Compiled React SPA (`frontend/dist`) including versioned `/sw-assets.json` for offline PWA (`B1`)
- Express REST API (`/api/*`)
- Native WebSocket server (`/ws?matchId=<id>&since=<seq>`)
- Autonomous always-live cricket simulator (`SIMULATOR_ENABLED=true`, `SIMULATOR_INTERVAL_MS=2500`)

> **Never run `npm run preview:local` in production.** That script targets only the isolated loopback test database (`krikbuzz_test@127.0.0.1:55432`).

## 2. Build & Start Commands (Render)
- **Runtime:** Node `>=22.0.0`
- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `npm start`
- **Health check path:** `/api/health` (returns HTTP `200 { "status": "ok" }`)
- **Plan requirement:** Non-sleeping service plan through **31 January 2027** so the autonomous simulator advances continuously without visitors and cold starts never interrupt WebSocket streams.

## 3. Database Migration & Seed Instructions
Run once per environment (never against unverified targets, and **do NOT apply** `003_drop_duplicate_ball_indexes.sql.proposed`):
```bash
# Applies reviewed checksummed migrations (001_initial_schema.sql, 002_simulator_and_replay.sql)
npm run db:migrate -w @krikbuzz/backend

# Seeds demo match, teams, and players idempotently (no duplicate rows on re-run)
npm run db:seed -w @krikbuzz/backend
```
- **What `001` creates:** 13 normalized tables (`schema_migrations`, `users`, `teams`, `players`, `matches`, `match_cycles`, `innings`, `balls`, `predictions`, `chat_messages`, `ball_commentary`, `innings_summaries`, `push_subscriptions`), constraints, partial indexes, and least-privilege RLS lock-down.
- **What `002` creates:** lossless replay fields, combined extras CHECK constraint, `next_delivery_at`, and cycle result metadata.
- **Rollback:** Migrations are additive. To roll back an app release on Render, redeploy the previous known-good commit SHA without dropping database tables.

## 4. Environment Variables (Set in Render Dashboard — Placeholders Only, Never Commit)

| Variable | Example / Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | Assigned automatically by Render |
| `HOST` | `0.0.0.0` |
| `LOG_LEVEL` | `info` |
| `DATABASE_URL` | Supabase PostgreSQL Shared Session Pooler URL (`:5432`) |
| `SUPABASE_CA_CERT_PATH` | Path to mounted Supabase Root CA cert (enforces `rejectUnauthorized: true`) |
| `PG_POOL_MAX` | `5` (safe default for Shared Session Pooler) |
| `JWT_SECRET` | Random secret ≥ 32 chars |
| `JWT_EXPIRES_IN` | `24h` |
| `SIMULATOR_ENABLED` | `true` |
| `SIMULATOR_INTERVAL_MS` | `2500` |
| `DEMO_MATCH_ID` | `demo` |
| `REDIS_URL` | Keep configured for shared Cloudflare quota tracking, even on one instance; set for multi-instance G1 Pub/Sub, shared 5/10s chat limiter & simulator leader lease |
| `GEMINI_API_KEY` | Google Gemini API key (backend-only secret) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `AI_ENABLED` | `true` (or `false` for deterministic fallback-only mode) |
| `AI_REQUEST_TIMEOUT_MS` | `5000` |
| `AI_MAX_RETRIES` | `2` |
| `AI_PROVIDER_RPM` / `AI_PROVIDER_RPD` | Provider-wide cap including retries (`15` / `500` free-tier defaults) |
| `AI_MODERATION_RPM` / `AI_MODERATION_RPD` | Default `7` / `220` |
| `AI_ASK_RPM` / `AI_ASK_RPD` | Default `5` / `160` |
| `AI_COMMENTARY_RPM` / `AI_COMMENTARY_RPD` | Default `3` / `120` |
| `AI_SUMMARY_RPM` / `AI_SUMMARY_RPD` | Default `2` / `40` |
| `AI_COMMENTARY_BATCH_SIZE` | `6` (set `1` for reversible single-delivery mode) |
| `AI_COMMENTARY_BATCH_WAIT_MS` | `16000` (aligned with `6 × 2500ms` cadence) |
| `AI_COMMENTARY_POLL_MS` | `1000` |
| `REDIS_KEY_PREFIX` | Optional namespace prefix (default `krikbuzz:`) isolating Pub/Sub, chat rate limiter, leader lease, and distributed AI quota keys |
| `APP_ORIGIN` | Optional comma-separated allowed WS origins (same-origin upgrades are always permitted; CLI clients omitting `Origin` remain supported) |
| `SIMULATOR_STALL_THRESHOLD_MS` | Default `15000` (reports `stalled: true` / `status: "degraded"` on `GET /api/health/status`) |
| `AI_COMMENTARY_MAX_BATCH_SIZE` | Default `12` (adaptive recovery ceiling when durable backlog grows; live batches stay at `AI_COMMENTARY_BATCH_SIZE=6`) |
| `AI_ROUTING_MODE` | `primary_only` (default) · `failover` (`Gemini → Groq/secondary → Cloudflare`) · `secondary_only` · `cloudflare_only` *(commentary allowlisted ball facts only)* |
| `AI_SECONDARY_ENABLED` | `false` (default). Optional Groq (`https://api.groq.com/openai/v1`) or OpenAI-compatible provider; requires `AI_SECONDARY_BASE_URL`, `AI_SECONDARY_API_KEY`, `AI_SECONDARY_MODEL`, `AI_SECONDARY_RPM`, `AI_SECONDARY_RPD` |
| `CLOUDFLARE_AI_ENABLED` | `false` (default). Set `true` with `AI_ROUTING_MODE=failover` to enable Workers AI as tertiary commentary provider |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Account ID (backend-only secret; never log or expose in `VITE_*`) |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Workers AI Read and Edit permissions on the target account (backend-only secret) |
| `CLOUDFLARE_AI_MODEL` | `@cf/ibm-granite/granite-4.0-h-micro` |
| `CLOUDFLARE_AI_RPM` / `CLOUDFLARE_AI_RPD` | Defaults 10 / 1000. On a dedicated Workers Free allocation, consider 6 / 6000 after verifying keyed-v2 locally. Both request and neuron caps apply. See [capacity and safety](AI_COMMENTARY.md). |
| `CLOUDFLARE_MAX_NEURONS_PER_DAY` | `8500` (hard-capped at `10000` free tier; 15% safety margin) |
| `CLOUDFLARE_INPUT_NEURONS_PER_1M` / `CLOUDFLARE_OUTPUT_NEURONS_PER_1M` | `1542` / `10158` (published Granite 4.0 H Micro rates) |
| `CLOUDFLARE_MAX_OUTPUT_TOKENS` | `320` |
| `CLOUDFLARE_AI_TIMEOUT_MS` | `10000` (observed keyed-v2 latencies of 5.14 and 6.28 seconds) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Optional (B2). `web-push@4.0.0` is installed in `@krikbuzz/backend`; live notifications require setting these over HTTPS |

## 5. Monitoring & Operations Through 31 January 2027
- **Uptime & stalled-seq check:** Probe `/api/health` (must return exact `{"status":"ok"}`), `/api/health/ready`, and verify `lastSeq` in `/api/matches/demo/scorecard` advances across two requests 6 seconds apart.
- **Storage growth check:** At `2.5s`/ball (`34,560` balls/day), estimate `~35 MB/week` for `balls` + `ball_commentary` rows plus indexes. Monitor Supabase disk quota weekly; archive old completed cycles only after explicit approval.
- **AI quota check:** At `2500ms`/ball (`34,560` balls/day), 6-ball batching needs `>= 4 RPM / 5,760 RPD` before retries or partial flushes. Default free-tier budgets (`AI_PROVIDER_RPM=15`, `AI_PROVIDER_RPD=500`, `AI_COMMENTARY_RPM=3`, `AI_COMMENTARY_RPD=120`) reserve capacity for moderation (`7/220`), Ask (`5/160`), and summaries (`2/40`), capping commentary at max `~2.08%` batched (`~0.35%` unbatched). Track `generated` vs `fallback` vs `pending` vs `missing` counts and oldest pending age via DB audit query (`scripts/audit-db-local.mjs` pattern). On quota exhaustion, commentary degrades honestly to labeled deterministic fallbacks while chat moderation fails closed (`503`).
- **Rollback:** Pin Render to the prior green commit SHA (`git log --oneline`), keep `AI_COMMENTARY_BATCH_SIZE=1` or `AI_ENABLED=false` kill-switches ready, and re-run `scripts/smoke-public.mjs` after rollback.

## 6. Post-Deploy Verification Commands (Run After Public URL Exists)
Run the unified PowerShell workflow (read-only by default; `-AllowMutations` is strictly opt-in):
```powershell
powershell -NoProfile -File scripts/post-deploy-verify.ps1 `
  -BaseUrl "https://krikbuzz-live-nip0.onrender.com" `
  -AllowedHosts "krikbuzz-live-nip0.onrender.com" `
  -RunBenchmark
```
It sequentially executes `scripts/deploy-preflight.mjs`, `scripts/smoke-public.mjs` (`redirect: 'error'`), `scripts/verify-deployed-browser.mjs` (guest nav across `320, 360, 390, 430, 768, 1024, 1440px`, Match Time Machine, offline PWA scorecard with zero `/api` cached), and optionally `scripts/benchmark-ws-remote.mjs` (`50×30`). See [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) for the full preflight checklist, `seq 9019→9020` sleep-gap analysis, and secondary AI provider setup.

# Or run individual checks directly:
```powershell
npm run ai:preflight
npm run deploy:preflight
curl.exe -sS https://<domain>/api/health
curl.exe -sS https://<domain>/api/health/ready
curl.exe -sS https://<domain>/api/matches/demo/scorecard

# Manual incognito checks (desktop + mobile HTTPS):
# - Confirm score advances over WSS with zero console errors
# - Confirm deep-link refresh (/matches/demo/scorecard, /matches/demo/commentary?seq=<N>)
# - Confirm offline PWA reload after online visit
# - Confirm Voice Ask (en-IN, hi-IN) and Web Push (once VAPID_SUBJECT is set) on consenting HTTPS phone
```

## 7. Future Zero-Additional-Cost Azure for Students Readiness (NOT Deployed — 30 Dec 2026+)

Repository templates prepared for cutover once academic credits activate (**do not deploy or retire Render/Supabase until independently verified**):
- `Dockerfile` & `.dockerignore`: multi-stage Node 22 Alpine image running as non-root `krikbuzz` user with `/api/health` `HEALTHCHECK`.
- `docker-compose.azure.yml`: `app` + persistent AOF `redis` (preserves daily Cloudflare neuron budget across container restarts) + `caddy` TLS reverse proxy (auto-HTTPS + native `/ws` WebSocket forwarding; requires explicit `APP_DOMAIN` host var and never receives `backend.env` secrets).
- `deploy/Caddyfile`: reverse proxy template parameterized by `{$APP_DOMAIN}`.
- **Optional custom database CA mount:** If connecting to a PostgreSQL server requiring a custom CA certificate, mount it read-only into `app` (`volumes: - /etc/krikbuzz/db-ca.crt:/etc/krikbuzz/db-ca.crt:ro`) and set `SUPABASE_CA_CERT_PATH=/etc/krikbuzz/db-ca.crt`. Always keep strict TLS verification enabled (`rejectUnauthorized: true`).
- `backend/src/db/migrations/003_drop_duplicate_ball_indexes.sql.proposed` + `.rollback.sql.proposed`: reviewed duplicate-index optimization (benchmarked strictly on isolated `krikbuzz_test`: `26.02 → 23.28 MB/day`, `10.51%` total saved, `31.8%` `balls` index saved; never auto-applied).

### Key Azure for Students Cost Controls (Verify in Portal Before Provisioning)
- **Account terms:** $100 USD credit / 12 months, no credit card required, spending limit enabled (subscription disables on exhaustion unless manually upgraded to Pay-As-You-Go).
- **12-month free services (official Microsoft Azure for Students terms — verify in portal before provisioning):** `750 hrs/mo` Linux VM on **`Standard_B1s`**, **`B2ats_v2`** (AMD), or **`B2pts_v2`** (Arm), plus `750 hrs/mo` Azure Database for PostgreSQL Flexible Server **`Standard_B1ms`** (1 vCore, 2 GiB RAM, `<= 32 GB` data + `32 GB` backup; **keep High Availability disabled**). **`Standard_B1ms` is NOT a free VM SKU** — do not provision a B1ms VM expecting free-service eligibility.
- **Hidden credit drains to watch:** Standard Public IPs carry hourly charges when provisioned/attached (delete unused IPs); Managed Disks beyond free allowances draw credit even when a VM is stopped (**deallocate**, do not only stop, when idle).
- **Blue/green cutover:** Keep existing Supabase as temporary database fallback while testing Azure VM; cut DNS/submitted URL only after running `scripts/post-deploy-verify.ps1` and a 20-minute idle simulator test.
- **Archival policy design (optional, never auto-run):** At `23.28 MB/day`, Azure PostgreSQL `32 GB` holds `~1,375` continuous days vs Supabase 500 MB free (`~21.5` days after dropping duplicate indexes). If retaining Supabase long-term, export old completed `match_cycles` + `balls` + `ball_commentary` to compressed JSON/object storage before any owner-approved retention prune so Match Time Machine links remain restorable.
