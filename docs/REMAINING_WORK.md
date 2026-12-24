# Krikbuzz Live — Definitive Remaining Work Matrix

Last updated: **23 December 2026** (Release candidate SHA: `5c1f8b39ed809207d06ba9a762da7253178254bb`).

Status legend:
- `IMPLEMENTED_AND_VERIFIED` — Built, tested with automated checks, verified against real behavior.
- `IMPLEMENTED_PENDING_VERIFICATION` — Code exists, needs staging/live/extended E2E verification.
- `PARTIALLY_IMPLEMENTED` — Core path works; specific enhancements remain.
- `NOT_IMPLEMENTED` — Scheduled for a future phase.
- `BLOCKED_BY_EXTERNAL_DEPENDENCY` — Waiting on external quota, account, or hosting action.

## Traceability Matrix

| Phase | Req | Feature | Priority | Status | Source Evidence | Remaining Work |
| --- | --- | --- | --- | --- | --- | --- |
| **1–2** | M1 | Auth, JWT, bcrypt, RBAC, `/login` & `/signup` | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/routes/auth.routes.ts`, `auth.service.ts`, `frontend/src/context/AuthContext.tsx` | Production smoke check in Phase 9 |
| **2.3** | M2 | Pure deterministic cricket scoring engine | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `shared/src/cricket/*` | Optional extended fuzz testing |
| **3.1** | M2 | Always-live 2.5s simulator, `SELECT ... FOR UPDATE`, cycle rollover | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/services/demo-simulator-runner.ts`, `simulator.service.ts` | Review optional migration `003` |
| **3.2–3.3** | M3 | Native `/ws?matchId&since`, keyset replay, heartbeat, 50-client test | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/realtime/*`, `frontend/src/hooks/useMatchStream.ts`, `scripts/benchmark-ws.mjs` | Public `wss://` 50-client test (Phase 9) |
| **3.4** | M3 | Two-browser simulator-enabled offline/reconnect E2E | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `playwright.live.config.ts`, `tests/e2e-live/dual-browser-reconnect.spec.ts` | Verified live (`6.3s` test, `10.1s` total) against `krikbuzz_test` after expanding `Stream diagnostics` to read `Seq: <N>` |
| **4** | M4 | Over predictions, `FOR UPDATE` locking, set-based settlement, leaderboard | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/repositories/prediction.repository.ts`, `PredictionPanel.tsx`, `LeaderboardCard.tsx` | Dual-browser live settlement E2E |
| **5.1** | M5 | Fan chat, `5/10s` sliding-window limiter, Gemini moderation, WS `chat_message` | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/services/ai/moderation.service.ts`, `chat.repository.ts`, `FanChatPanel.tsx` | Redis distributed limiter (Phase 7) |
| **5.2.2** | M6 | Durable commentary (`SKIP LOCKED`), `AbortController`, `AiQuotaManager`, grounded Ask + evidence | Mandatory | `PARTIALLY_IMPLEMENTED` | `commentary.service.ts`, `commentary.repository.ts`, `ask.service.ts`, `ai.quota.ts`, `AiCommentaryFeed.tsx`, `AskTheMatchPanel.tsx` | All engineering & grounding verified; real free-tier AI commentary coverage is `~0.35%` (requires higher quota or over batching) |
| **5.2.2** | M6 | 100% live AI commentary coverage (`34,560` balls/day) | Mandatory | `BLOCKED_BY_EXTERNAL_DEPENDENCY` | `commentary.service.ts` (`generateForBatch`), `commentary-batch.test.ts`, `docs/AI_EVALUATION.md` | Free-tier Gemini (`~15 RPM / 500 RPD`, commentary budget `120 RPD`) yields `~0.35%` unbatched (`120/day`), **`~2.08%` at 6-ball over batching (`720/day`, 6× gain)**, or **`~4.17%` at 12-ball batching (`1,440/day`, 12× gain)**. 100% coverage (`5,760` req/day even batched by 6) is physically blocked on a higher-quota provider or paid tier |
| **5.3** | G2 / D3 | AI innings summary (3 grounded highlights) & "What Did I Miss?" | Good-to-Have / Demo | `IMPLEMENTED_AND_VERIFIED` | `summary.service.ts` (`buildInningsHighlightCandidates`, `selectInningsHighlightsWithValidation`, `ensureMissingSummaries`, `buildCatchUpFromBalls`), `innings_summary_ready` WS event, `ai.quota.ts` (`summary` budget), `InningsSummaryCard.tsx`, `WhatDidIMissBanner.tsx` | Real PostgreSQL idempotency + `108/108` unit/API + dual-browser live offline E2E verified locally; genuine LLM calls remain disabled in automated tests (fallback labeled honestly) |
| **6** | M7 / D1 / D2 / D6 / D9 | Full scorecard, Worm/Manhattan/Momentum charts, replay scrubber, timeline filters, bottom nav | Mandatory / UX | `IMPLEMENTED_AND_VERIFIED` | `shared/src/scorecard.ts` (`overSummaries` + rolling 12-legal-ball `momentumRuns`, `boundaries`, `extras`), `scorecard.repository.ts`, `ScorecardPanel.tsx`, `MatchAnalyticsPanel.tsx` (Worm/Manhattan/Momentum/Table + keyboard scrubber + `REPLAY MODE` + `Jump to live`), `LiveMatchPreview.tsx` | Optional manual screen-reader walkthrough (NVDA/VoiceOver) |
| **7** | G1 | Redis Pub/Sub cross-instance WS fan-out + v1 envelope validation | Good-to-Have | `IMPLEMENTED_AND_VERIFIED` | `redis-bridge.ts` (`version: 1`), `server.ts`, `env.ts` (`REDIS_URL`), `redis-bridge.test.ts`, `scripts/test-redis-two-instances.mjs` | **Verified live:** 2 Node processes (`3021`/`3022`), 25 clients/server (50 total), 30 deliveries (`4744–4773`): `missing: 0`, `duplicates: 0`, `outOfOrder: 0`, `passed: true` |
| **8** | B1–B3 | Offline PWA (versioned SW + IndexedDB), Web Push wicket alerts, Voice Ask | Bonus | `IMPLEMENTED_AND_VERIFIED` | `sw.js`, `offline-scorecard.ts`, `manifest.webmanifest`, `AskTheMatchPanel.tsx` (EN/HI Voice Ask + TTS), `push.repository.ts`, `push.service.ts`, `push.routes.ts`, `WicketAlertsToggle.tsx` | Live browser Web Push delivery (`B2`) requires `web-push` transport + `VAPID_*` keys over HTTPS (Phase 9) |
| **9** | Ops | Single-origin Render deployment, public `wss://` 50-client benchmark | Mandatory | `BLOCKED_BY_EXTERNAL_DEPENDENCY` | `docs/DEPLOYMENT.md`, `docs/OPERATIONS_RUNBOOK.md`, `scripts/smoke-public.mjs`, `scripts/benchmark-ws-remote.mjs` | Local single-origin prod probe passed (`/` 200, `/login` 200, `/api/health` 200, `/api/health/ready` 200, unknown API 404 JSON, missing asset 404, native `/ws` ball frame). Public deploy & `wss://` evaluator checks remain **UNVERIFIED** pending approved Render URL |
| **10** | Docs | Final submission README, diagrams, 3-line summary, walkthrough prep | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `README.md`, `docs/INTERVIEW_WALKTHROUGH.md`, `ARCHITECTURE.md`, `docs/OPERATIONS_RUNBOOK.md`, `docs/*` | Repo creation date (`22 Dec 2026, 00:40 IST`), `50` commits, `28/28` green CI & 3-line summary (`<=600` chars) verified. Refresh live URL & public `wss://` numbers after Phase 9 |

## Release Candidate Evaluator Matrix (`5c1f8b3`)

| Check | Local / Isolated Result | Public Deployment Result |
| --- | --- | --- |
| `GET /api/health` exact `{"status":"ok"}` | PASS (prod single-origin & unit tests) | UNVERIFIED (awaiting Render URL) |
| `GET /api/health/ready` | PASS (`200 {"status":"ready"}`) | UNVERIFIED (awaiting Render URL) |
| `POST /api/auth/signup` & `/login` | PASS (unit + real DB `test:integration`) | UNVERIFIED (awaiting Render URL) |
| `GET /api/matches` includes `demo` | PASS | UNVERIFIED (awaiting Render URL) |
| `GET /api/matches/demo/balls?since=<seq>` | PASS (strictly increasing integer `seq`) | UNVERIFIED (awaiting Render URL) |
| `/ws?matchId=demo&since=<seq>` (`type: "ball"`, increasing `seq`) | PASS (1,500/1,500, 50×30) | UNVERIFIED (awaiting Render URL) |
| `POST /api/matches/demo/predictions` (`0-5`, `6-10`, `11+`) | PASS (unit + real DB concurrency) | UNVERIFIED (awaiting Render URL) |
| `GET /api/matches/demo/leaderboard` | PASS | UNVERIFIED (awaiting Render URL) |
| `POST /api/matches/demo/chat` (normal / `422` / `429`) | PASS (unit + real DB burst) | UNVERIFIED (awaiting Render URL) |
| `POST /api/matches/demo/ask` (grounded `{answer}`) | PASS | UNVERIFIED (awaiting Render URL) |
| `POST /api/matches/demo/simulate` (guest `401`, fan `403`) | PASS | UNVERIFIED (awaiting Render URL) |
| 3-second simulator cadence | PASS locally (`SIMULATOR_INTERVAL_MS=2500`) | UNVERIFIED (public RTT/tier) |
| 50-client 1-second delivery latency | PASS locally (`1,500/1,500`, 0 gaps/dups) | UNVERIFIED (`wss://` clock-bounded test pending) |
| 2-instance Redis Pub/Sub (`G1`) | PASS locally (`3021`/`3022`, 50 clients, `4744–4773`) | Optional on Render |
| Dual-browser offline reconnect (`M3`/`D3`) | PASS locally (`tests/e2e-live`) | UNVERIFIED (staging/public) |
| Offline PWA (`B1`) / Voice Ask (`B3`) / Web Push (`B2`) | B1/B3 verified locally; B2 infra built | HTTPS mic + `VAPID_*` keys pending Phase 9 |
| Free-tier Gemini 100% live commentary (`M6`) | `BLOCKED_BY_EXTERNAL_DEPENDENCY` (`~2.08%` at 6-ball batch) | Requires higher quota / paid key |
