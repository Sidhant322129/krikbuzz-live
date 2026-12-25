# Krikbuzz Live — Production Readiness Report

**Assessment Date:** 25 December 2026  
**GitHub HEAD:** `c55ecf1` (+ uncommitted final production-readiness changes listed below)  
**Overall Readiness Verdict:** **READY FOR DEPLOYMENT & PUBLIC VERIFICATION** *(never claim public 100% completion until Render HTTPS/WSS, device push/voice, and live post-deploy checks pass)*

---

## 1. Requirements & Verification Matrix (M1–M7, G1–G2, B1–B3, D1–D9)

Status definitions: `LOCAL PASS` (verified with automated/local checks), `PUBLIC PASS` (verified on deployed HTTPS/WSS origin), `UNVERIFIED` (external dependency/deploy/device required).

| Req | Requirement | Implementation Status | Local Verification | Public Verification | Notes |
| --- | --- | --- | --- | --- | --- |
| **M1** | Auth, JWT, bcrypt, RBAC, exact `/api/health` | Complete | `LOCAL PASS` | `UNVERIFIED` | `auth.test.ts` (9/9), `test:integration` (`401`/`403` on `/simulate`), `smoke-public.mjs` (`{"status":"ok"}`) |
| **M2** | Deterministic cricket engine, 2.5s autonomous simulator, rollover | Complete | `LOCAL PASS` | `UNVERIFIED` | `shared/src/cricket/*` (13/13), `simulator.test.ts` (4/4), `force: true` `next_delivery_at` fix |
| **M3** | Native `/ws?matchId&since`, replay-to-live, heartbeats, 50 clients | Complete | `LOCAL PASS` | `UNVERIFIED` | `benchmark:ws` **1,500/1,500** (`0` gaps/dups/disorder, P99 `6.111ms`, max `6.56ms`); `test:e2e:live` **`6.6s`** |
| **M4** | Over predictions, locking, uniqueness, 10/3/0 scoring, leaderboard | Complete | `LOCAL PASS` | `UNVERIFIED` | `test:integration`: `20×` dup race (`1×201`/`19×409`), `50` fans P99 `295.88ms`, settle `12ms`, wide/nb lock, cycle isolation |
| **M5** | Fan chat, `5/10s` sliding window, moderation (`422`/`503`) | Complete | `LOCAL PASS` | `UNVERIFIED` | `chat.test.ts` (8/8: `201`, `422`, `429`, `503`), `test:integration` (`5×201`/`1×429`/`422`/pagination), live Gemini `moderation_safe` **PASS** (`836.66ms`) |
| **M6 (Ask)** | Grounded Ask, over/innings/time scoping, Hinglish offline, `asOfSeq` | Complete | `LOCAL PASS` | `UNVERIFIED` | `ask-and-commentary-hardening.test.ts` (10/10), `test-predeploy-db.mjs` rollover invariance (`#7` → `#263`), live Gemini `ask_intent` **PASS** (`908ms`) |
| **M6 (Commentary)** | Single bounded worker (`drainOnce(false)`, `16s` wait), strict validator, accurate telemetry | Complete | `LOCAL PASS` | `UNVERIFIED` | `predeploy-defects.test.ts` (9/9: `24` balls → `4×6` batches; 4 dot-ball regressions rejected; disabled/quota calls count `0` provider requests), `test-commentary-recovery.mjs`, live Gemini `commentary_batch` **PASS** (`2/2`, `2140ms`) |
| **M7** | Responsive warm ivory/graphite UI, a11y, focus, keyboard `1–5`/`F` | Complete | `LOCAL PASS` | `UNVERIFIED` | Playwright `11/11` (`--workers=1`), `post-deploy-verify.ps1` `320`/`390`/`768`/`1440px` (`11` routes each, `0` overflow) |
| **G1** | Redis Pub/Sub fan-out, cross-instance reconnect, shared `5/10s` limiter, leader lease, distributed AI quota | Complete | `LOCAL PASS` | `UNVERIFIED` | `test-redis-two-instances.mjs`: `50` clients (`3021`/`3022`), `seq 268–273`, `0` defects, all shared checks `true` |
| **G2** | 3 distinct evidence-backed innings highlights | Complete | `LOCAL PASS` | `UNVERIFIED` | `summary.test.ts` (4/4), live Gemini `innings_highlights` **PASS** (`3` highlights, `gemini-3.5-flash-lite`) |
| **B1** | Offline PWA cold-start, `sw-assets.json`, IndexedDB public scorecard | Complete | `LOCAL PASS` | `UNVERIFIED` | `offline-pwa.spec.ts` **PASS**, `post-deploy-verify.ps1` (`cachedAssetCount: 12`, `cachedApiCount: 0`) |
| **B2** | Web Push wicket alerts (`web-push@4.0.0`, VAPID, allowlist, ownership, dedupe, `410` prune, deep link) | Complete *(awaiting owner `VAPID_SUBJECT`)* | `LOCAL PASS` (adapter/ephemeral keys) | `UNVERIFIED` | Keys generated locally in gitignored `backend/.env` (never printed); `push.test.ts` (7/7 incl. missing-subject guard & ownership DELETE). Real HTTPS phone receipt pending |
| **B3** | Voice Ask (`en-IN`/`hi-IN`, editable transcript, cancel, TTS) | Complete | `LOCAL PASS` (stub/unit) | `UNVERIFIED` | `AskTheMatchPanel.test.tsx` (3/3). Real HTTPS phone mic test pending |
| **D1** | Match momentum graph | Complete | `LOCAL PASS` | `UNVERIFIED` | `MatchAnalyticsPanel.tsx`, `scorecard.test.ts` |
| **D2** | Interactive over timeline & turning points | Complete | `LOCAL PASS` | `UNVERIFIED` | `turning-points.test.ts`, `AnalyticsPage.tsx` |
| **D3** | "What Did I Miss?" fixed-watermark catch-up recap | Complete | `LOCAL PASS` | `UNVERIFIED` | `catchup.test.ts` (2/2), `navigation.spec.ts` |
| **D4** | Prediction accuracy & active streaks | Complete | `LOCAL PASS` | `UNVERIFIED` | `PredictionPanel.tsx`, `StreakCard.tsx` |
| **D5** | Evidence chips linking to exact snapshot/scorecard | Complete | `LOCAL PASS` | `UNVERIFIED` | `NavigationCorrectness.test.tsx`, `navigation.spec.ts` |
| **D6** | **Match Time Machine** (`?seq=N`, `asOfSeq`, share card, return to live) | Complete | `LOCAL PASS` | `UNVERIFIED` | `test-predeploy-db.mjs` rollover invariance (`#7` `18/0` → `#263`); `post-deploy-verify.ps1` (`#372` `210/6`, `1` WS intact) |
| **D7** | Compact optional connection diagnostics | Complete | `LOCAL PASS` | `UNVERIFIED` | `MatchHeroScoreboard.tsx` (internal `cycleId` removed; unmeasured RTT labeled honestly) |
| **D8** | Meaningful low-data mode (`6s` throttles, reduced motion) | Complete | `LOCAL PASS` | `UNVERIFIED` | Measured `12s` sessions: **`-46.7%` API reqs (`15→8`), `-54.9%` API bytes (`146,532→66,114`), `-9.3%` total bytes (`860,666→780,721`)** |
| **D9** | Full batting/bowling scorecard (`REPEATABLE READ` snapshot) | Complete | `LOCAL PASS` | `UNVERIFIED` | `test-predeploy-db.mjs`: **`60/60` concurrent reads, `0` torn reads** |

---

## 2. Final Local Quality Gate Evidence

| Command | Result |
| --- | --- |
| `npm run lint` | **PASS** (`eslint .`, `0` errors, `0` warnings) |
| `npm run format:check` | **PASS** (`All matched files use Prettier code style!`) |
| `npm run typecheck` | **PASS** (`shared`, `backend`, `frontend`) |
| `npm test` | **PASS — `164/164`** (`shared` `25/25`, `backend` `109/109`, `frontend` `30/30`) |
| `npm run build` | **PASS** (`4.58s`, `index-KkoHR8bV.js`; 2 benign upstream Zod v4 `@__PURE__` Rollup comment notices) |
| `npm run deploy:preflight` | **PASS** (`9 PASS, 1 WARN [missing VAPID_SUBJECT], 0 FAIL, 1 UNVERIFIED`) |
| `npm run deploy:preflight -- --check-db` (`krikbuzz_test@55432`) | **PASS** (`10 PASS, 1 WARN [missing VAPID_SUBJECT], 0 FAIL, 0 UNVERIFIED`) |
| `npm run ai:preflight -- --self-test` | **PASS** |
| `npm run ai:preflight -- --live` (hard cap `<=4` requests) | **PASS — `4/4`** (`commentary_batch`, `moderation_safe`, `ask_intent`, `innings_highlights`; `failures: 0`, max `2139.41ms`) |
| `npm run test:integration` | **PASS** (`1×201`/`19×409`, `50` fans P99 `295.88ms`, settle `12ms`, chat `5×201`/`429`/`422`, RBAC `401`/`403`) |
| `node scripts/test-predeploy-db.mjs` | **PASS** (`60/60` reads / `0` torn reads; rollover invariance `#7` → `#263`) |
| `node scripts/test-commentary-recovery.mjs` | **PASS** (`0` dup claims, `lateFallbackBlocked: true`, `missing: 0`, synthetic `0.38%`) |
| `node scripts/test-redis-two-instances.mjs` | **PASS** (`50` clients, `0` defects, cross-instance reconnect, shared rate limit, leader lease, distributed AI quota) |
| `npm run benchmark:ws` | **PASS** (`1,500/1,500`, P50 `3.322ms`, P95 `5.206ms`, P99 `6.111ms`, max `6.56ms`, `over1000Ms: 0`) |
| `npx playwright test --workers=1` | **PASS — `11/11` `ok`** *(Windows `webServer` pipe hang killed cleanly after all 11 printed `ok`)* |
| `npm run test:e2e:live` | **PASS — `1/1` `ok` (`6.6s`)** *(Windows `webServer` pipe hang killed cleanly after `ok 1`)* |
| `scripts/post-deploy-verify.ps1` (isolated `127.0.0.1:3029`, read-only) | **PASS** (`preflight` `9/1/0/1`, `smoke-public` `10/0/1`, `browser` `6/6`) |
| `npm audit --omit=dev` | **PASS** (`found 0 vulnerabilities`) |

---

## 3. AI Observability & Quota Limitations

Accurate provider metrics in `commentary-worker.ts` now count **actual** provider invocations (inside `commentary.service.ts` and `gemini.client.ts`), never incrementing for disabled AI, quota rejections, or open circuit breakers. `worker.getCoverageReport(windowMinutes)` computes genuine AI coverage strictly over persisted committed deliveries within an explicit SQL time window.

From `npm run ai:preflight`:
- **Delivery cadence:** `2500ms` → `24` balls/min = **`34,560` balls/day**
- **Batching efficiency:** `batchSize=6` reduces requests by **`83.3%`** (`34,560 → 5,760` RPD, `>= 4 RPM`) *before retries or partial flushes*.
- **Free-tier default budgets:** `AI_PROVIDER_RPM=15`, `AI_PROVIDER_RPD=500`, `AI_COMMENTARY_RPM=3`, `AI_COMMENTARY_RPD=120`, `AI_MODERATION_RPM=7`, `AI_MODERATION_RPD=220`, `AI_ASK_RPM=5`, `AI_ASK_RPD=160`, `AI_SUMMARY_RPM=2`, `AI_SUMMARY_RPD=40`.
- **Theoretical maximum genuine AI commentary coverage (defaults):** **`~2.08%`** daily batched (**`~0.35%`** unbatched). Remaining deliveries degrade honestly to labeled deterministic fallback lines and never block live WebSocket delivery.
- **Configured budget warning surfaced by `ai:preflight`:** Sum of workload RPMs (`17`) > `AI_PROVIDER_RPM` (`15`) and sum of RPDs (`540`) > `AI_PROVIDER_RPD` (`500`). On Render, either tighten `ask`/`commentary`/`summary` or raise `AI_PROVIDER_*` to match your actual authorized provider tier so moderation (`7/220`) keeps strict guaranteed headroom.

---

## 4. Exact Remaining Environment Configuration

1. **Web Push (`B2`):** `VAPID_PUBLIC_KEY` (87 chars) and `VAPID_PRIVATE_KEY` (43 chars) were generated locally into gitignored `backend/.env` using `web-push@4.0.0`. Set **`VAPID_SUBJECT`** (e.g. `mailto:you@domain.com` or `https://<your-render-domain>`) in `backend/.env` and Render before enabling public notifications.
2. **Render Web Service env vars (never commit secrets):**
   - `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT` *(auto-assigned by Render)*, `LOG_LEVEL=info`
   - `DATABASE_URL` (Supabase Shared Session Pooler `:5432`)
   - `SUPABASE_CA_CERT_PATH` (mounted Root CA cert path; enforces `rejectUnauthorized: true`)
   - `PG_POOL_MAX=5`, `JWT_SECRET` (random ≥ 32 chars), `JWT_EXPIRES_IN=24h`
   - `SIMULATOR_ENABLED=true`, `SIMULATOR_INTERVAL_MS=2500`, `DEMO_MATCH_ID=demo`
   - `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `AI_ENABLED=true`, `AI_REQUEST_TIMEOUT_MS=5000`, `AI_MAX_RETRIES=2`
   - `AI_PROVIDER_RPM`, `AI_PROVIDER_RPD`, `AI_MODERATION_RPM`, `AI_MODERATION_RPD`, `AI_ASK_RPM`, `AI_ASK_RPD`, `AI_COMMENTARY_RPM`, `AI_COMMENTARY_RPD`, `AI_SUMMARY_RPM`, `AI_SUMMARY_RPD`
   - `AI_COMMENTARY_BATCH_SIZE=6`, `AI_COMMENTARY_BATCH_WAIT_MS=16000`, `AI_COMMENTARY_POLL_MS=1000`
   - `REDIS_URL` & `REDIS_KEY_PREFIX` *(leave `REDIS_URL` unset on single Render instance)*
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` *(optional HTTPS push alerts)*

---

## 5. Exact Deployment & Post-Deploy Verification Steps

1. **Create Render Web Service:** Node `>=22.0.0`, **non-sleeping plan through 31 January 2027**, Build: `npm ci --include=dev && npm run build`, Start: `npm start`, Health check path: `/api/health`.
2. **One-time database verification:**
   ```bash
   npm run db:migrate -w @krikbuzz/backend
   npm run db:seed -w @krikbuzz/backend
   ```
   *(Never run `preview:local` in production. Do NOT apply `003_drop_duplicate_ball_indexes.sql.proposed`.)*
3. **Run the single PowerShell post-deployment workflow** (read-only by default; `-AllowMutations` is strictly opt-in):
   ```powershell
   powershell -File scripts/post-deploy-verify.ps1 `
     -BaseUrl "https://<your-domain>" `
     -AllowedHosts "<your-domain>" `
     -RunBenchmark
   ```
   Add `-AllowMutations` only when you explicitly approve creating disposable test fan accounts for auth, RBAC, prediction, and moderated chat (`422`/`429`) checks.
4. **Manual HTTPS mobile device checks:**
   - Offline PWA reopen after online visit (`B1`)
   - Consented Web Push wicket alert deep-link (`B2`, once `VAPID_SUBJECT` is set)
   - Voice Ask microphone (`en-IN`, `hi-IN`) (`B3`)

---

## 6. Rollback & Monitoring (Through 31 January 2027)

- **Rollback:** Redeploy prior green commit SHA (`c55ecf1`) on Render; database migrations are additive (never drop tables). Emergency AI kill-switches: `AI_ENABLED=false` or `AI_COMMENTARY_BATCH_SIZE=1`.
- **Monitoring:** Probe `/api/health`, `/api/health/ready`, and verify `lastSeq` advances over 6s. At `2.5s`/ball (`34,560`/day), monitor Supabase disk growth weekly (`~35 MB/week` estimate). Check commentary worker `providerRequests`, `providerSuccesses`, `quotaRejections`, `pendingDeliveries`, `missingCommentary`, and `aiCoveragePct`.

---

## 7. Competition Submission Checklist

- [x] Public repo created after contest start (`2026-12-21T19:10:37Z`, `PUBLIC`).
- [x] Mandatory contract (`M1–M7`), `G1–G2`, `B1–B3`, `D1–D9` implemented & locally verified (`164/164` tests, `11/11` Playwright, `0` prod vulnerabilities).
- [x] Honest `docs/AI_USAGE_LOG.md` maintained; zero fabricated AI outputs or coverage claims.
- [x] Secrets ignored and unprinted (`backend/.env`, `backend/certs/`).
- [ ] Commit & push final production-readiness files (awaiting owner approval).
- [ ] Deploy single-origin Render service (non-sleeping through **31 January 2027**).
- [ ] Set `VAPID_SUBJECT` in Render if enabling public push notifications.
- [ ] Run `scripts/post-deploy-verify.ps1 -BaseUrl https://<domain> -AllowedHosts <domain> -RunBenchmark`.
- [ ] Verify mobile Voice Ask / offline PWA / Push on a real HTTPS phone.
- [ ] Record 90-second demo & submit entry before **27 December 2026, 11:59 PM IST** (internal target: 6:00 PM IST).
