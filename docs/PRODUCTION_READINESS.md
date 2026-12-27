# Krikbuzz Live — Production Readiness Report

**Assessment Date:** 27 December 2026
**Branch:** `feature/final-zero-cost-hardening` (from `origin/main` `093bf4b`; **uncommitted, not deployed**)
**Public Deployment:** `https://krikbuzz-live-nip0.onrender.com` *(not modified during this run; live AI calls = `0`)*

---

## 1. Root Causes Fixed in This Hardening Pass

1. **Innings-transition mismatch (`179/8 — Need 1 off 120` → `0/0 — Need 180 off 120`):**
   - At the final delivery of Innings 1 (`seq = S`), `MatchSessionContext.tsx` and `LiveMatchPreview.tsx` picked `stream.latestBall.score` (`179/8, inningsNumber: 1`) because `stream.lastSeq >= snapshot.lastSeq`, while reading Innings 2 `snapshot.targetRuns = 180` and `remainingLegalBalls = 120`.
   - Fixed with shared pure `shared/src/live-state.ts` (`reconcileLiveMatchState`, `shouldAcceptScorecardSnapshot`, optional explicit `maxWickets` override) guaranteeing every displayed field comes from one consistent `(cycleId, inningsNumber, lastSeq)` state, wired across `MatchSessionContext.tsx`, `LiveMatchPreview.tsx`, `ContextualMatchStrip.tsx`, `LiveOverviewPage.tsx`, `AskPage.tsx`, and `ScorecardPage.tsx`.
   - Expanded `scorecard.repository.ts` cache key with `inningsNumber`, `status`, and active crease player IDs.
2. **Simulator timing & wake-from-sleep anti-burst:**
   - Folded normal fast-path ticks (~75–80% of deliveries) into ONE atomic CTE (`balls` + `ball_commentary` + `innings` + `matches`), saving 2 remote DB RTTs/ball.
   - Reset `next_delivery_at` / `nextDeadlineMs` to `now + interval` when behind schedule (`> interval`) so host wake never fires burst deliveries.
   - Added bounded `p50`/`p95`/`p99` tick/DB/scheduling percentiles and separated `activeGapsOverThreshold` from `downtimeGaps`.
3. **AI commentary validator false positives, prompt cost & fallback quality:**
   - Production sample (`129` AI, `55` fallback after provider success, `18,025` prompt / `4,154` completion tokens across `31` successes = `~13,004.8` neurons/day projected).
   - Compacted `cloudflareBatchFormat` prompt (preserving all 4 `CLOUDFLARE_STYLE_EXAMPLES` and strict factual guards).
   - Fixed 4 reproducible false positives caught by `scripts/eval-ai-commentary.mjs` (`"defence from <batter>"`, `"Without"`/`"End"`, `secondaryExtraRuns` on `no_ball + bye/leg_bye`, verified `chaseWon`) **plus 1 additional false positive caught by the independent held-out suite `scripts/eval-ai-heldout.mjs`**: `"for 4 runs total"` on `no_ball + 3` (`contradicted_boundary` guard on `for 4` / `for 6`).
   - Added `unsupported_temporal_claim` guard and FNV-1a-seeded natural fallback commentary covering 24 delivery scenarios (`48/48` unique lines; `300/300` exhaustive combinations passed).
4. **Commentary latency, fair anti-starvation backlog & quota honesty:**
   - Separated live (`<= 60s`) vs recovery (`> 60s`) delivery-to-commentary delay, added rolling `5m`/`15m` `p50`/`p95`/`p99` (bounded `<= 512` samples), split `currentOldestPendingAgeMs` from `lifetimeMaxBacklogAgeMs`.
   - Replaced strict `liveFirst` sorting with **fair weighted `ROW_NUMBER()` slot reservation** (`staleSlots = max(1, floor(limit / 3))`, `freshSlots = max(1, limit - staleSlots)`) preventing permanent starvation of >60s rows under continuous live traffic.
   - Updated `scripts/ai-preflight.mjs` so obsolete pre-few-shot `163/100` data can never trigger `budgetSufficientForFullCommentary: true` alone; surfaces `CLOUDFLARE_AI_RPD=1000` default bottleneck and `OBSOLETE_HISTORICAL_SAMPLE_ONLY` / `CONSERVATIVE_NEURON_BUDGET_INSUFFICIENT` warnings.
5. **Graceful Docker/SIGTERM shutdown bug caught during local container runtime test:**
   - `realtimeHub.close()` waited indefinitely inside `wss.close()` on lingering sockets in `wss.clients`, hitting the 10s `forceExitTimer` (`10,378ms`, exit code `1`).
   - Updated `backend/src/realtime/websocket-server.ts` to close `wss.clients` with a `250ms` grace period before `terminate()` and a `1s` safety cap, hardened `backend/src/realtime/redis-bridge.ts` unsubscribe/quit cleanup, and phased `backend/src/server.ts` shutdown (producers → resources with per-step timeouts → HTTP server → PG pool). Result: **`372ms`, exit code `0`**.
6. **Ask AI, grammar & asymmetric `maxWickets`:**
   - Added `extras` deterministic intent (`total extras`, `wides`, `no-balls`, `byes`, `leg-byes`) on both live and historical paths.
   - Fixed singular/plural grammar (`1 run`, `1 ball`, `1 delivery`, `1 wicket`).
   - Aligned `maxWickets` across `shared/src/cricket/match.ts`, `snapshot.repository.ts`, `ask.service.ts`, and `shared/src/live-state.ts`.
7. **Frontend test warnings:**
   - Wrapped voice callback invocations in `act(...)` in `AskTheMatchPanel.test.tsx`; stubbed `window.scrollTo` in `frontend/src/test/setup.ts`.

---

## 2. Freshly Verified Local Results (2026-12-27 — Post-Review Fixes)

| Gate | Scope | Result |
| --- | --- | --- |
| `npm run lint` | Entire workspace | **PASS** (`0` errors, `0` warnings) |
| `npm run format:check` | Entire workspace | **PASS** (Prettier clean) |
| `npm run typecheck` | `shared`, `backend`, `frontend` | **PASS** |
| Single-worker Vitest (`--maxWorkers=1`) | `shared` / `backend` / `frontend` | **PASS — `243/243`** (`shared`: `40`, `backend`: `168`, `frontend`: `35`, zero warnings) |
| `npm run build` | `shared`, `backend`, `frontend` | **PASS** (Vite `5.13s`) |
| `npm audit` & `npm audit --omit=dev` | Lockfile (`--audit-level=low`) | **PASS** (`found 0 vulnerabilities` — prior run this branch, dependencies unchanged) |
| `node scripts/eval-ai-commentary.mjs` | Expanded template eval (~100+ patterns × 5 player triples) | **PASS — `551/551` (`100%`)**, `0` FP, `0` FN, `48/48` unique fallbacks |
| `node scripts/eval-ai-heldout.mjs` | Held-out adversarial + cross-ball + fallback matrix | **PASS — `40/40`**, `0` FP, `0` FN, cross-ball caught, `300/300` exhaustive fallbacks |
| `npm run ai:preflight -- --self-test` | Offline capacity gating (incl. `3/120 + 1/6000 = 1560/day`) | **PASS** (`27.08%`, `budgetSufficientForFullCommentary: false`) |
| `npm run ai:cloudflare:preflight -- --self-test` | Offline self-test | **PASS** |
| `npm run deploy:preflight` | Local env (no `--check-db`) | **PASS** (`10 PASS, 0 WARN, 0 FAIL, 1 UNVERIFIED` — prior run this branch) |
| `npm run test:integration` | `krikbuzz_test@55432` | **PASS** (`20×` race `1×201/19×409`, `50` fans P99, settle `19.7ms`, chat `5×201/429/422`, RBAC `401/403`) |
| `node scripts/test-predeploy-db.mjs` | `krikbuzz_test@55432` | **PASS** (`60/60` reads / `0` torn reads; rollover `#7→#248` invariant) |
| `node scripts/test-commentary-recovery.mjs` | `krikbuzz_test@55432` | **PASS** (`20/20`, `0` dup claims, `lateFallbackBlocked: true`) |
| `node scripts/test-commentary-backlog-starvation.mjs` | `krikbuzz_test@55432` (`70×4` concurrent + fairness + guards) | **PASS** (`0` overlaps, `0` short rounds, `0` ownership mismatches; `10/10` stale FIFO; 8/8 guards) |
| `node scripts/test-redis-two-instances.mjs` | `krikbuzz_test` + `krikbuzz-redis` | **PASS** (`50` clients, `seq 249–254`, `0` defects, all 5 distributed checks passed) |
| `node scripts/test-hardening-lease-and-timing.mjs` | Default `6379` AND non-default `16379` | **PASS** (autoRenew 2.8× TTL, stale clear, timer stop, proxy disconnect/recovery, CTE rollback, SIGKILL takeover) |
| `node scripts/measure-local-cadence.mjs` (`20` balls @ `2500ms`) | Real-time bounded drain (`krikbuzz_test` + Redis) | **PASS** (`50.06s`, `0` > 3s, max WS `2516.72ms`, initial & final `20/20` fallback, `0` missing/pending/failed/blank) |
| `node scripts/measure-local-cadence.mjs` (`500` balls @ `250ms`) | **Accelerated** bounded drain (separate from real-time) | **PASS** (`126.15s`, `3` cycles, initial `498` fb + `2` pending → final `500/500` fb in `1,032ms`, `0` missing/failed/blank) |
| Earlier real-time 500-ball soak (`2500ms`, pre-drain script) | `seq 786–1285`, `1,249.96s` | `0` > 3s, max WS `2590.28ms`, drift `-7.61ms`, snapshot `498` fb + `2` pending *(final status of those 2 rows: unknown)* |
| `npm run benchmark:ws` (`50×30`) | Single-process harness | **PASS** (`1,500/1,500`, P50 `3.021ms`, P95 `4.741ms`, P99 `5.348ms`, max `5.682ms`, `0` defects) |
| `node scripts/benchmark-db-storage-local.mjs` | Isolated temp schema in `krikbuzz_test` | **PASS** (`25.86 → 23.13 MB/day`, `10.57%` total saved, `32.1%` `balls` index saved, rollback verified; proposed only) |
| `docker compose` + `caddy validate` | `APP_DOMAIN=krikbuzz.example.local` / unset check | **PASS** (`Valid configuration`, unset exits `1`, zero secrets exposed to Caddy) |
| `npx playwright test --workers=1` | Disposable temp copy (`os.tmpdir()\kb-pw-verify`, port `3131`) | **PASS — `11/11` (`23.5s`)** *(zero real-repo screenshots modified)* |

---

## 3. Cloudflare Neuron Cost Comparison (`eval-ai-commentary.mjs`, Offline Estimates)

| Strategy | Batches/Day | Est. Prompt Tok | Est. Out Tok (Concise / Cons.) | Daily Neurons (Concise / Cons.) | Delta vs Prod (`13,004.8`) | Fits `8,500` Cap (Concise / Cons.) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Prod baseline (`batch=6`)** | 5,760 | 581.5 (meas.) | 134.0 (meas.) | **13,004.8** | — | No |
| Compact `batch=4` (`11s` wait) | 8,640 | 282 | 64 / 76 | 9,374.0 / 10,427.2 | −27.9% | No / No |
| **Compact `batch=6` (`16s` wait)** | 5,760 | 336 | 94 / 112 | **8,484.3** / 9,537.5 | **−34.8%** | **Yes** / No |
| **Compact `batch=8` (`21s` wait)** | 4,320 | 381 | 124 / 148 | **7,979.4** / 9,032.6 | **−38.6%** | **Yes** / No |
| Compact `batch=10` (`26s` wait) | 3,456 | 428 | 154 / 184 | 7,687.2 / 8,740.4 | −40.9% | Yes / No |
| Compact `batch=12` (`31s` wait) | 2,880 | 475 | 184 / 220 | 7,492.4 / 8,545.6 | −42.4% | Yes / No |

> **Honest caveat:** These are offline heuristic token estimates at published Granite rates (`1,542` in / `10,158` out neurons per 1M tokens). Real production coverage depends on actual model token usage and validator acceptance rate — keep `maxPartialRetries = 0` to preserve neuron headroom, and verify with one authorized live probe after merge.

---

## 4. Database Free-Tier Storage Projections & Azure Readiness

- **Scope included vs excluded:** Storage measurements cover **`balls` + `ball_commentary` heaps and indexes only** (`3,456` synthetic rows scaled `10×` to `34,560`/day). Excluded: `match_cycles` (~144/day), `innings` (~288/day), `innings_summaries` (~288/day), `predictions`/`chat_messages` (fan-activity dependent), `users`, `push_subscriptions`, and PostgreSQL WAL/bloat/autovacuum overhead.
- **Current Supabase free tier (500 MB):** **`25.86 MB/day`** (`181.02 MB` / 7d, `775.78 MB` / 30d, `1,551.56 MB` / 60d → **`~19.3` days** before overhead).
- **After reviewed `003_drop_duplicate_ball_indexes.sql.proposed` (rollback verified on isolated temp schema; NOT applied to public/prod):** **`23.13 MB/day`** (`161.88 MB` / 7d, `693.75 MB` / 30d, `1,387.50 MB` / 60d → **`~21.6` days**, **`10.57%` total saved**, `balls` index bytes `892,928 → 606,208` = `32.1%` saved). `EXPLAIN` plans switched cleanly from `idx_balls_match_seq` / `idx_balls_innings_order` to unique constraint indexes `balls_match_id_seq_key` / `balls_innings_id_over_number_delivery_index_key`.
- **Docker container verification (local `krikbuzz-live:local-verify`, `367.77 MB`):** Non-root `krikbuzz` (`uid=100`), `0` forbidden files/secrets in image, Compose YAML valid with env override, non-local plain-TCP `DATABASE_URL` rejected, Redis AOF persisted across restart, `/api/health` + `/api/health/ready` + `/ws` contiguous across restart (`[1, 2] → [3, 4]`), graceful `SIGTERM` exit code **`0`** in **`372ms`** (down from `10,143ms` / exit `1`).
- **Azure for Students (30 Dec 2026+):** Official offer provides `$100` credit / 12 months (no card, spending limit enabled), `750 hrs/mo` Linux VM on **`Standard_B1s`**, **`B2ats_v2`**, or **`B2pts_v2`** (note: **`Standard_B1ms` is NOT a free VM SKU**), and `750 hrs/mo` PostgreSQL Flexible Server **`Standard_B1ms`** (`32 GB` data + `32 GB` backup, HA disabled → **`~1,383 days`** at `23.13 MB/day` for `balls` + `ball_commentary` excluding other tables/WAL). Ready templates: `Dockerfile`, `.dockerignore`, `docker-compose.azure.yml`, `deploy/Caddyfile`. Remember to monitor Standard Public IP and Managed Disk charges and **deallocate** unused VMs.
