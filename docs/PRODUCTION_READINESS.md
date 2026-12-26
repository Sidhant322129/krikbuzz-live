# Krikbuzz Live — Production Readiness Report

**Assessment Date:** 26 December 2026
**Deployed Public Origin:** https://krikbuzz-live-nip0.onrender.com (serving `da6571f`, CI `51759896389` green)
**Local Working Tree:** `da6571f` + uncommitted reliability, AI-failover router, stale-score/offline/push UX, WS origin fix, and fail-closed test guards (**not yet deployed**)
**Overall Readiness Verdict:** **CONDITIONAL — LOCAL & READ-ONLY PUBLIC VERIFICATION GREEN; HOSTING SLEEP & AI QUOTA REMAIN OWNER GATES**

---

## 1. Key Findings & Resolved Defects (2026-12-26 Pass)

1. **Forensic diagnosis of `seq 9019 → 9020` gap (confirmed on live Render):**
   - `9018`: `2026-12-25T17:16:36.973Z` (`cycleId: 2b6054da-94ca-4c70-909a-6cbbd2493599`, `innings: 1`)
   - `9019`: `2026-12-25T17:16:39.473Z` (same cycle/innings)
   - `9020`: `2026-12-26T09:50:45.052Z` (same cycle/innings — **`59,646s` = `16h 34m 06s`** gap!)
   - `9021`: `2026-12-26T09:50:47.032Z` (`+1.98s`), `9022`: `+2.499s`, `9023`: `+2.499s`.
   - **Verdict:** Zero missing sequence numbers and zero rollover bugs — pure **Render free-instance sleep/suspension** freezing the process until inbound traffic woke it. Always-live continuity is `BLOCKED` until the owner moves to a non-sleeping plan through **31 January 2027**.
2. **Same-origin WebSocket origin validation bug caught & fixed:**
   - When `APP_ORIGIN` was set to dev origin `http://localhost:5173`, `backend/src/server.ts` + `websocket-server.ts` rejected same-origin `http://127.0.0.1:3029` browser upgrades with `403`. Fixed to always permit same-origin upgrades (`Origin` host === `Host` header) alongside `allowedOrigins` and CLI clients omitting `Origin`, while blocking foreign cross-origin browsers (`403`).
3. **Redis reconnect recovery bug fixed across all 4 Redis modules:**
   - `redis-bridge.ts`, `chat-rate-limit.ts`, `simulator-lease.ts`, and `ai.quota.redis.ts` previously set `connected = false` on `'error'` permanently. All 4 now restore readiness on `'ready'`.
4. **Long-running reliability improvements:**
   - `simulator.service.ts`: freshness monitoring, `gapsOverThreshold` (`>3000ms`), `stalled` watchdog warning, safe timer re-arm, and public-safe `GET /api/health/status` (preserving exact `/api/health` → `{"status":"ok"}` and `/api/health/ready` → `{"status":"ready"}`).
   - `demo-simulator-runner.ts`: bounded `cycleCache`/`inningsCache` (`64` entries).
   - `pool.ts`: TCP `keepAlive: true` (`10s` initial delay).
   - `ask.service.ts`: live `REPEATABLE READ READ ONLY` snapshot reads.
   - `logger.ts`: added redaction for `ai_secondary_api_key`, `vapid_private_key`, `redis_url`, `p256dh`, `auth`, `push_endpoint`.
   - `frontend/vite.config.ts` & `sw.js`: added `ContextualMatchStrip` chunk to `sw-assets.json` (`krikbuzz-shell-v5`).
   - `MatchHeroScoreboard.tsx`, `WicketAlertsToggle.tsx`, `PredictionPanel.tsx`, `FanChatPanel.tsx`, `LiveOverviewPage.tsx`: honest stale-score delay pill (`>=12s`), reload-persistent push subscription state, offline read-only write disables, and discoverable `"Time Machine"` header link.

---

## 2. Final Verification Gate Results

| Gate | Target | Result |
| --- | --- | --- |
| `npm run lint` | Local tree | **PASS** (`0` errors, `0` warnings) |
| `npm run format:check` | Local tree | **PASS** (Prettier clean) |
| `npm run typecheck` | `shared`, `backend`, `frontend` | **PASS** |
| `npm test` | Local tree | **PASS — `184/184`** (`shared`: `25`, `backend`: `129`, `frontend`: `30`) |
| `npm run build` | Local tree | **PASS** (`7.03s`, `sw-assets.json` 7 assets) |
| `npm audit` & `npm audit --omit=dev` | Lockfile | **PASS** (`found 0 vulnerabilities`) |
| `npm run deploy:preflight -- --check-db` | `krikbuzz_test@55432` | **PASS** (`11 PASS, 0 WARN, 0 FAIL, 0 UNVERIFIED`) |
| `npm run ai:preflight` | Local redacted config | **PASS** (`routingMode: primary_only`, `sum 15/500`, gap `5,640 RPD`) |
| `npm run test:integration` | `krikbuzz_test@55432` | **PASS** (`1×201`/`19×409`, `50` fans P99 `409.87ms`, settle `18.1ms`, chat `5×201`/`429`/`422`, RBAC `401`/`403`) |
| `node scripts/test-predeploy-db.mjs` | `krikbuzz_test@55432` | **PASS** (`60/60` reads / `0` torn reads; rollover `#7`→`#248` invariant) |
| `node scripts/test-commentary-recovery.mjs` | `krikbuzz_test@55432` | **PASS** (`0` dup claims, `lateFallbackBlocked: true`, `missing: 0`) |
| `node scripts/test-redis-two-instances.mjs` | `krikbuzz_test@55432` + `krikbuzz-redis` | **PASS** (`50` clients, `seq 511–516`, `0` defects, incl. `distributedCloudflareNeuronsPassed: true`) |
| `npm run benchmark:ws` | Local single-process | **PASS** (`1,500/1,500`, P50 `5.475ms`, P99 `13.285ms`, max `14.016ms`) |
| `scripts/krikbuzz-links.mjs` | Isolated `127.0.0.1:3029` | **PASS** (`Unique issues: 0`) |
| `scripts/post-deploy-verify.ps1 -AllowLocalHttp` | Isolated `127.0.0.1:3029` | **PASS** (`smoke` `10/0/1`, `browser` `9/9` across 7 viewports, Time Machine `#314` `wsCount: 1`, offline `13` assets / `0` `/api`) |
| `npx playwright test --workers=1` | Isolated `3117` / `krikbuzz_test` | **PASS — `11/11` `ok`** *(cancelled cleanly after Windows pipe hang)* |
| `npm run test:e2e:live` | Isolated `3127` / `krikbuzz_test` | **PASS — `1/1` `ok` (`6.3s`)** *(cancelled cleanly after Windows pipe hang)* |
| Public `post-deploy-verify.ps1 -RunBenchmark` | `https://krikbuzz-live-nip0.onrender.com` (`da6571f`) | **PASS** (`smoke` `10/0/1`, `browser` `9/9` across 7 viewports, `#10114` `wsCount: 1`, offline `12` assets / `0` `/api`, **`50×30` `wss://` `1,500/1,500`**, P50 `76.25ms`, P95 `89.25ms`, P99 `360.25ms`, max raw `361.25ms`, `upperBoundMaxMs: 556.5ms`, `intervalsOver3000Ms: 0`) |
| Public `12s` reconnect check | `https://krikbuzz-live-nip0.onrender.com` (`da6571f`) | **PASS** (`10522→10527`, `restCount: 5`, `replayedMatchedRest: true`, `2` live frames, `0` gaps/dups) |
| Historical `#5764` probe | `https://krikbuzz-live-nip0.onrender.com` (`da6571f`) | **PASS** (`34/3`, `4.4 ov`, `cycle=24`, `inn=2`, `Ask: direct_db verified=5764`) |
| GitHub Actions CI (`da6571f`) | `main` | **PASS** (run `51759896389`, `2026-12-25T09:04:09Z`) |

---

## 3. Sustainable AI Commentary Capacity Analysis

From `npm run ai:preflight`:
- **Delivery cadence:** `2500ms` → `24` balls/min = **`34,560` balls/day**
- **6-ball batching:** reduces calls by `83.3%` → **`>= 4 RPM / 5,760 RPD`** lower bound *(before retries, partial flushes, moderation, Ask, and summaries)*.
- **Current local config:** `AI_PROVIDER_RPM=15`, `AI_PROVIDER_RPD=500`, `moderation: 6/200`, `ask: 4/140`, `commentary: 4/120`, `summary: 1/40` (`sum == 15/500`, zero contention!).
- **Remaining gap:** `remainingGapRpm: 0`, **`remainingGapRpd: 5,640`** → **`2.08%` max daily AI coverage** batched (`0.35%` unbatched).
- **Optional 3-provider commentary failover chain (`ai.router.ts`, `openai-compatible.client.ts`, `cloudflare.client.ts`, `cloudflare.budget.ts`):** disabled by default (`AI_ROUTING_MODE=primary_only`, `AI_SECONDARY_ENABLED=false`, `CLOUDFLARE_AI_ENABLED=false`). Wired **strictly for allowlisted ball-fact commentary** (never chat, user IDs, or Ask questions). In `failover` mode the chain runs **`Gemini → Groq/OpenAI-compatible → Cloudflare Workers AI → deterministic fallback`**.
- **Cloudflare Workers AI measured live preflight (`npm run ai:cloudflare:preflight`, `2026-12-26`, 1 request):** `@cf/ibm-granite/granite-4.0-h-micro` returned `authOk: true`, `schemaValid: true`, `usageSource: "reported"`, **`342` prompt / `147` completion tokens (`489` total) = `2.02059` neurons/batch** (`0.336765` neurons/ball at published `1,542` in / `10,158` out neurons per `1M` tokens), latency **`5,809.61 ms`**, `5/6` passed strict validation (`seq_1` caught as `contradicted_wicket` and replaced by fallback). At **`8,500` neurons/day** safety cap (15% below `10,000`), Cloudflare sustains **`~4,206` batches = `25,236` balls/day (`~73.02%`)** (`~25,956` balls / **`~75.10%`** combined with Gemini `120 RPD`, before retries/partial flushes/rejections). Set `CLOUDFLARE_AI_RPM=6` and `CLOUDFLARE_AI_RPD=4200` on Render so the neuron cap (not default `RPD=1000`) governs coverage, and keep `CLOUDFLARE_AI_TIMEOUT_MS=10000`.

---

## 4. Exact Render Env Changes & Owner Actions

1. **Always-on hosting (resolves `seq 9019→9020` sleep gap):** upgrade the Render Web Service from free-sleeping to a non-sleeping plan (or deploy the same single-origin Node 22 build on an always-on host) through **31 January 2027**. After upgrading, run a real **20-minute zero-traffic idle test** (`~480` balls expected, every gap `<= 3s`).
2. **Optional Render env vars for new local hardening (never commit secrets):**
   - `SIMULATOR_STALL_THRESHOLD_MS=15000`
   - `AI_COMMENTARY_MAX_BATCH_SIZE=12`
   - `REDIS_KEY_PREFIX=krikbuzz:`
   - `AI_ROUTING_MODE=primary_only` (default) / `failover` (only after supplying secondary provider credentials)
   - `AI_SECONDARY_ENABLED=false` (set `true` only with `AI_SECONDARY_BASE_URL`, `AI_SECONDARY_API_KEY`, `AI_SECONDARY_MODEL`, `AI_SECONDARY_RPM`, `AI_SECONDARY_RPD`)
   - `APP_ORIGIN=https://krikbuzz-live-nip0.onrender.com` *(optional — same-origin upgrades now always succeed)*
   - Ensure `AI_MODERATION_RPM=6`, `AI_MODERATION_RPD=200`, `AI_ASK_RPM=4`, `AI_ASK_RPD=140`, `AI_COMMENTARY_RPM=4`, `AI_COMMENTARY_RPD=120`, `AI_SUMMARY_RPM=1`, `AI_SUMMARY_RPD=40`, `AI_PROVIDER_RPM=15`, `AI_PROVIDER_RPD=500` match your authorized tier.
3. **Consenting HTTPS mobile device checks:**
   - **B1 PWA:** Open `https://krikbuzz-live-nip0.onrender.com/matches/demo/scorecard`, wait 5s, enable Airplane Mode, close tab, reopen URL → confirm cached scorecard, timestamp, stale banner, disabled writes.
   - **B2 Push:** Sign in as disposable fan, tap **Wicket alerts**, grant permission, lock phone, wait for a live wicket → confirm background alert arrives and tapping opens `/matches/demo/commentary?seq=N`.
   - **B3 Voice Ask:** Open `/matches/demo/ask`, test **EN (`en-IN`)** and **HI (`hi-IN`)** mic, verify editable transcript before Send, Cancel, mic denial, and optional TTS playback.
4. **Opt-in public mutation verification plan (NOT executed automatically):**
   - Run only with explicit approval: `powershell -NoProfile -File .\scripts\post-deploy-verify.ps1 -BaseUrl "https://krikbuzz-live-nip0.onrender.com" -AllowedHosts "krikbuzz-live-nip0.onrender.com" -AllowMutations -RunBenchmark` (creates disposable `smoke-*@krikbuzz.test` fan accounts verifying signup `201`, login `200`, fan `/simulate` `403`, prediction `201`/`409`, chat `422` without leak, and independent `5/10s` `429` window).
5. **Secret hygiene:** If any prior DB password was ever pasted in an earlier chat session, rotate it privately in Supabase and update `DATABASE_URL` on Render + local `backend/.env`.
