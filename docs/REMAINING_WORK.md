# Krikbuzz Live — Verified Evidence & Remaining Work Matrix

Last updated: **24 December 2026** (Base Git HEAD: `86c630e` + uncommitted Phase 1 & master-run local changes).

Status legend:
- `LOCAL PASS` — Implemented and verified locally with automated checks/probes.
- `PUBLIC PASS` — Verified against the approved deployed HTTPS/WSS origin.
- `FAILED` — Reproduced failure requiring remediation.
- `UNVERIFIED` — Cannot be verified in this environment (missing deployment, credentials, quota, npm registry access, or hardware).

## Complete Traceability Matrix (M1–M7, G1–G2, B1–B3, D1–D9)

| Req | Feature | Local Status | Public Status | Source & Verification Evidence | Notes / Remaining Work |
| --- | --- | --- | --- | --- | --- |
| **M1** | Auth, JWT, bcrypt, RBAC, `/api/health` exact JSON | `LOCAL PASS` | `UNVERIFIED` | `auth.routes.ts`, `auth.service.ts`, `health.routes.ts`, `auth.test.ts` (9/9), `test:integration` (`401` guest, `403` fan on `/simulate`) | Admin `201` simulation exercised in unit/mocked route; live Render check pending |
| **M2** | Deterministic pure cricket engine, autonomous 2.5s simulator, cycle rollover | `LOCAL PASS` | `UNVERIFIED` | `shared/src/cricket/*` (13/13), `demo-simulator-runner.ts`, `simulator.test.ts` (4/4), live `3029` cadence (`seq 162→163` in `3.2s`) | Long-duration production cadence & rollover monitoring pending deploy |
| **M3** | Native `/ws?matchId&since`, replay-to-live, heartbeats, 50 clients | `LOCAL PASS` | `UNVERIFIED` | `backend/src/realtime/*`, `useMatchStream.ts`, `websocket.test.ts` (5/5), `benchmark:ws` (**1,500/1,500**, max `5.91ms`, `0` gaps/dups), `dual-browser-reconnect.spec.ts` (`13.1s`) | Public `wss://` synchronized 50×30 run pending Render URL (`scripts/benchmark-ws-remote.mjs` hardened with `/api/time` clock bounds & `committedAt`) |
| **M4** | Over predictions, locking, DB uniqueness, 10/3/0 scoring, leaderboard | `LOCAL PASS` | `UNVERIFIED` | `prediction.repository.ts`, `predictions.test.ts` (7/7), `test:integration` (`20×` dup race: `1×201`/`19×409`; `50` fans P99 `261.25ms`; wide/nb lock; 9 combos; `5×` idempotent settle `12.25ms`; cycle isolation) | Live 2nd-browser leaderboard check on public origin pending deploy |
| **M5** | Fan chat, `5/10s` sliding window, moderation (`422` / `503`), persistence | `LOCAL PASS` | `UNVERIFIED` | `chat-rate-limit.ts` (in-memory + atomic Redis Lua), `moderation.service.ts`, `chat.test.ts` (8/8), `test:integration` (`5×201` + `6th 429`, `422` abuse, pagination) | Live Gemini moderation test requires `GEMINI_API_KEY` + `AI_ENABLED=true` |
| **M6 (Ask)** | Grounded Ask, over/innings/time scoping, Hinglish offline, pinned `asOfSeq` | `LOCAL PASS` | `UNVERIFIED` | `ask.service.ts`, `ask-and-commentary-hardening.test.ts` (10/10), `snapshot.test.ts` (1/1), live `3165` probe (`Kitne chhakke lage?` → `direct_db`, `yesterday` → `unsupported`, `asOfSeq=171` immutable across `172→173`) | Genuine LLM intent classification pending authorized key/quota |
| **M6 (Commentary)** | Single bounded batched worker, `SKIP LOCKED` leases, strict factual validator, provider-wide cap | `LOCAL PASS` | `UNVERIFIED` | `commentary-worker.ts`, `commentary.service.ts`, `commentary.repository.ts`, `ai.quota.ts`, `commentary-worker.test.ts` (2/2), `test-commentary-recovery.mjs` (`0` dup claims, `lateFallbackBlocked: true`, `missing: 0`) | **Free-tier live coverage ceiling:** at `2.5s`/ball (`34,560`/day), 6-ball batching needs `>=4 RPM / 5,760 RPD` before retries. Default `3 RPM / 120 RPD` yields max `~2.08%` genuine AI coverage; remainder honestly labeled `fallback` |
| **M7** | Responsive warm ivory/graphite UI, a11y, focus, keyboard `1–5`/`F`, account-switch clear | `LOCAL PASS` | `UNVERIFIED` | `MatchLayout.tsx`, `MatchSessionContext.tsx`, `NavigationCorrectness.test.tsx` (3/3), Playwright `11/11` (`--workers=1`) | Manual screen-reader walkthrough (NVDA/VoiceOver) recommended before final demo |
| **G1** | Redis Pub/Sub fan-out, cross-instance reconnect, shared `5/10s` chat limit, owner-bound simulator lease | `LOCAL PASS` | `UNVERIFIED` | `redis-bridge.ts`, `chat-rate-limit.ts`, `simulator-lease.ts`, `test-redis-two-instances.mjs` (`3021`/`3022`, `50` clients, `missing: 0`, `duplicates: 0`, `outOfOrder: 0`, `crossInstanceReconnectOk: true`, `sharedRateLimitPassed: true`, `leaderLeaseTakeoverPassed: true`) | Single Render instance runs safely with `REDIS_URL` unset; automatic failover untested without 2 live Render instances |
| **G2** | 3 distinct evidence-backed innings highlights | `LOCAL PASS` | `UNVERIFIED` | `summary.service.ts`, `summary.test.ts` (4/4), `InningsSummaryCard.tsx` | Real LLM ID selection pending authorized Gemini key/quota |
| **B1** | Offline PWA cold-start, versioned `sw-assets.json`, IndexedDB public scorecard | `LOCAL PASS` | `UNVERIFIED` | `MatchLayout.tsx` (offline cold-start fix), `vite.config.ts` (`sw-assets.json`), `sw.js` (`krikbuzz-shell-v4`), `TimeMachineAndOffline.test.tsx` (2/2), `tests/e2e/offline-pwa.spec.ts` (PASS, `0` `/api` in Cache Storage) | Real HTTPS mobile device install & offline reopen check pending deploy |
| **B2** | Web Push wicket alerts (`web-push` adapter, allowlist, match scope, dedupe, 404/410 prune, retry) | `LOCAL PASS` (infra/fake transport) | `UNVERIFIED` | `shared/src/push.ts`, `push.service.ts`, `web-push-sender.ts`, `push.test.ts` (5/5), `WicketAlertsToggle.tsx` | Requires `npm install -w @krikbuzz/backend web-push`, `VAPID_*` keys, and consenting HTTPS device receipt |
| **B3** | Voice Ask (`en-IN` / `hi-IN`, editable transcript, cancel, TTS, Hinglish intents) | `LOCAL PASS` (stub/unit) | `UNVERIFIED` | `AskTheMatchPanel.tsx`, `AskTheMatchPanel.test.tsx` (3/3), `ask.service.ts` | Requires real consenting HTTPS mobile device mic check |
| **D1** | Match momentum graph | `LOCAL PASS` | `UNVERIFIED` | `shared/src/scorecard.ts`, `MatchAnalyticsPanel.tsx` | — |
| **D2** | Interactive over-by-over timeline & turning points | `LOCAL PASS` | `UNVERIFIED` | `shared/src/scorecard.ts` (`computeTurningPoints`), `AnalyticsPage.tsx`, `turning-points.test.ts` | Live `3165` computed `7` verified turning points |
| **D3** | "What Did I Miss?" catch-up summary with fixed watermark & cycle splits | `LOCAL PASS` | `UNVERIFIED` | `summary.service.ts`, `WhatDidIMissBanner.tsx`, `catchup.test.ts` (2/2), `navigation.spec.ts` | — |
| **D4** | Prediction accuracy & active streaks | `LOCAL PASS` | `UNVERIFIED` | `PredictionPanel.tsx`, `StreakCard.tsx` | — |
| **D5** | Evidence chips linking to exact snapshot/scorecard | `LOCAL PASS` | `UNVERIFIED` | `AskTheMatchPanel.tsx`, `MatchMomentPanel.tsx`, `NavigationCorrectness.test.tsx` | — |
| **D6** | Historical replay scrubber & **Match Time Machine** (`?seq=N`, `asOfSeq`, share card) | `LOCAL PASS` | `UNVERIFIED` | `snapshot.repository.ts`, `MatchMomentPanel.tsx`, `CommentaryPage.tsx`, `snapshot.test.ts`, live `3165` immutability probe (`#171` unchanged across `172→173`) | — |
| **D7** | Compact optional connection diagnostics | `LOCAL PASS` | `UNVERIFIED` | `MatchHeroScoreboard.tsx`, `useMatchStream.ts` (`recoveredCount`, `reconnects`, `lastSync`, `cacheAge`, `aiProvenance`, `RTT: unmeasured`; internal `cycleId` removed) | — |
| **D8** | Meaningful low-data mode | `LOCAL PASS` | `UNVERIFIED` | `MatchSessionContext.tsx` (`6000ms` reconcile throttle), `AiCommentaryFeed.tsx` (`6000ms` refetch throttle), `6` recent balls | Byte-saving delta benchmark over seeded sessions optional |
| **D9** | Full batting/bowling scorecard | `LOCAL PASS` | `UNVERIFIED` | `scorecard.repository.ts`, `ScorecardPanel.tsx`, `ScorecardPage.tsx`, `live-match.spec.ts` | — |

## Hardened Verification Harness & Tooling Status

- `scripts/krikbuzz-links.mjs` (relocated from root with browser globals declared): `LOCAL PASS` (`--self-test`); root `eslint .` now `0` errors / `0` warnings.
- `scripts/smoke-public.mjs`: `LOCAL PASS` (`--self-test` rejects all 11 negative fixtures). Live read-only run against isolated `3165` confirmed `9 PASS`, `1 UNVERIFIED` (mutations skipped in read-only mode), and caught the expected dual-uncoordinated-writer race when `3165` ran alongside existing `3029` without Redis.
- `scripts/benchmark-ws-remote.mjs`: `LOCAL PASS` (`--self-test` fails synthetic 2s delay and marks uncertain clock bounds `UNVERIFIED`).
- `npm audit --omit=dev`: `UNVERIFIED` in this sandbox (`403 Forbidden` to npmjs advisory endpoint); zero new dependencies were added during this run.
- **Public Render Deployment & `wss://` Checks:** `UNVERIFIED` (pending external Render Web Service creation — see [DEPLOYMENT.md](./DEPLOYMENT.md)).
