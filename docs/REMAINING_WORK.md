# Krikbuzz Live — Definitive Remaining Work Matrix

Last updated: **22 December 2026** (post-`f09fb67` + local Phase 5.2.2 corrections).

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
| **3.4** | M3 | Two-browser simulator-enabled offline/reconnect E2E | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `playwright.live.config.ts`, `tests/e2e-live/dual-browser-reconnect.spec.ts` | Verified `seq 102 -> 109` (7 missed deliveries) without refresh; add to CI when ready |
| **4** | M4 | Over predictions, `FOR UPDATE` locking, set-based settlement, leaderboard | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/repositories/prediction.repository.ts`, `PredictionPanel.tsx`, `LeaderboardCard.tsx` | Dual-browser live settlement E2E |
| **5.1** | M5 | Fan chat, `5/10s` sliding-window limiter, Gemini moderation, WS `chat_message` | Mandatory | `IMPLEMENTED_AND_VERIFIED` | `backend/src/services/ai/moderation.service.ts`, `chat.repository.ts`, `FanChatPanel.tsx` | Redis distributed limiter (Phase 7) |
| **5.2.2** | M6 | Durable commentary (`SKIP LOCKED`), `AbortController`, `AiQuotaManager`, grounded Ask + evidence | Mandatory | `PARTIALLY_IMPLEMENTED` | `commentary.service.ts`, `commentary.repository.ts`, `ask.service.ts`, `ai.quota.ts`, `AiCommentaryFeed.tsx`, `AskTheMatchPanel.tsx` | All engineering & grounding verified; real free-tier AI commentary coverage is `~0.35%` (requires higher quota or over batching) |
| **5.2.2** | M6 | 100% live AI commentary coverage (`34,560` balls/day) | Mandatory | `BLOCKED_BY_EXTERNAL_DEPENDENCY` | `commentary.service.ts` (`generateForBatch`), `commentary-batch.test.ts`, `docs/AI_EVALUATION.md` | Free-tier Gemini (`~15 RPM / 500 RPD`, commentary budget `120 RPD`) yields `~0.35%` unbatched (`120/day`), **`~2.08%` at 6-ball over batching (`720/day`, 6× gain)**, or **`~4.17%` at 12-ball batching (`1,440/day`, 12× gain)**. 100% coverage (`5,760` req/day even batched by 6) is physically blocked on a higher-quota provider or paid tier |
| **5.3** | G2 / D3 | AI innings summary (3 grounded highlights) & "What Did I Miss?" | Good-to-Have / Demo | `IMPLEMENTED_AND_VERIFIED` | `summary.service.ts` (`buildInningsHighlightCandidates`, `selectInningsHighlightsWithValidation`, `ensureMissingSummaries`, `buildCatchUpFromBalls`), `innings_summary_ready` WS event, `ai.quota.ts` (`summary` budget), `InningsSummaryCard.tsx`, `WhatDidIMissBanner.tsx` | Real PostgreSQL idempotency + `108/108` unit/API + dual-browser live offline E2E verified locally; genuine LLM calls remain disabled in automated tests (fallback labeled honestly) |
| **6** | M7 / D9 | Full scorecard, analytics worm/manhattan charts, timeline scrubber, bottom nav | Mandatory / UX | `IMPLEMENTED_AND_VERIFIED` | `shared/src/scorecard.ts` (`overSummaries`), `scorecard.repository.ts`, `ScorecardPanel.tsx`, `MatchAnalyticsPanel.tsx` (zero-dep SVG Worm & Manhattan charts + phase breakdown), `LiveMatchPreview.tsx` (team badges, sticky mobile score, low-data mode, mobile bottom nav) | Optional manual screen-reader walkthrough (NVDA/VoiceOver) |
| **7** | G1 | Redis Pub/Sub cross-instance WS fan-out + distributed rate limiting | Good-to-Have | `IMPLEMENTED_AND_VERIFIED` | `backend/src/realtime/redis-bridge.ts`, `server.ts`, `env.ts` (`REDIS_URL`), `redis-bridge.test.ts` (Docker `krikbuzz-redis` 2-instance fan-out verified, 0 self-echoes, graceful single-instance degradation when unset) | Optional Redis distributed chat rate limiter for multi-node deployments |
| **8** | B1–B3 | Offline PWA, Web Push wicket alerts, Voice Ask | Bonus | `NOT_IMPLEMENTED` | `push_subscriptions` table exists | Implement after Phase 6–7 |
| **9** | Ops | Single-origin Render deployment, public `wss://` 50-client benchmark | Mandatory | `BLOCKED_BY_EXTERNAL_DEPENDENCY` | `docs/DEPLOYMENT.md` | Local single-origin prod probe passed (`/` 200, `/login` 200, `/api/health` 200, `/api/health/ready` 200, unknown API 404 JSON, missing asset 404, native `/ws` ball frame). Public deploy requires explicit approval + Render dashboard setup |
| **10** | Docs | Final submission README, diagrams, 3-line summary, walkthrough prep | Mandatory | `PARTIALLY_IMPLEMENTED` | `ARCHITECTURE.md`, `docs/*` | Refresh final diagrams & benchmarks after Phase 9 |
