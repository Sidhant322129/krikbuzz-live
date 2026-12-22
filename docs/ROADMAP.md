# Project Roadmap — Krikbuzz Live

- **Start:** 22 December 2026
- **Internal deadline:** 27 December 2026, 6:00 PM IST
- **Final submission deadline:** 27 December 2026, 11:59 PM IST
- **Operational SLA:** Live and healthy through 31 January 2027

## Phase Breakdown

| Phase | Name | Scope | Exit Gate | Status |
| --- | --- | --- | --- | --- |
| **1.1** | Foundation Preparation | Environment audit, `AGENTS.md`, `.gitignore`, `.gitattributes`, `.env.example`, docs, `ARCHITECTURE.md`, RTM | All docs created, secrets excluded, Git status verified | **Done (`2d6b398`)** |
| **1.2** | Monorepo & Tooling Scaffold | Root/workspace configs, TypeScript strict, ESLint, Prettier, Vitest, Express `/api/health`, Vite + React + Tailwind shell, CI workflow | `typecheck`, `lint`, `format:check`, `test`, `build`, server probes green | **Done (`1f86cfa`)** |
| **1.2.1** | Security Remediation & Foundation Verification | Upgrade `zod` to `4.6.7`, clean temp `npm ci` build, Playwright 6-viewport E2E + screenshots, static-asset 404 fix, regression & redaction tests | `npm audit --omit=dev` = 0, 21 unit + 3 E2E green | **Done (`1f86cfa`)** |
| **2.1** | Database Architecture, Security & Persistence | Close dev audit (0 vulns), `pg` pool with strict TLS, `transaction.ts`, `001_initial_schema.sql` (13 tables + RLS), advisory-locked `migrate.ts`, repeatable `seed.ts`, `GET /api/health/ready`, DB contract tests | `npm audit` = 0, 30 unit + 3 E2E green; live Supabase migration & seed verified | **Done (`b1a5bd7`)** |
| **2.2** | Secure Authentication & RBAC (M1) | `@krikbuzz/shared` auth schemas, `bcryptjs`, `jsonwebtoken` (`HS256`), `express-rate-limit`, `authenticate`/`authorize`, `/api/auth/{signup,login,me}`, `/login` & `/signup` UI, `sessionStorage` context | 41/41 unit + 4/4 Playwright E2E green, 0 vulns | **Done (`2ef384f`)** |
| **2.3** | Deterministic Cricket Scoring Engine | Pure `shared/src/cricket/` engine (`applyDelivery`, `replayDeliveries`, stats, buckets, free hits, wickets, strike rotation, domain events) | 53/53 unit tests green, fixture exact match, 10k balls ~25ms | **Done (`920271f`)** |
| **3.1** | Persistent Always-Live Match Simulator | `matches`/`balls` repo, `MatchSimulatorService`, `demo-simulator-runner.ts` (`SELECT ... FOR UPDATE`), migration `002_simulator_and_replay.sql` applied on live Supabase, `GET /api/matches`, `/balls?since=`, `/scorecard`, admin `/simulate` | Live Supabase autonomous ticks + restart + 2-instance verified (`b0b6065`) | **Done (`b0b6065`)** |
| **3.2** | Resilient Native WebSockets (M3) | `shared/src/realtime/`, `ws` server on `/ws?matchId&since`, keyset replay-to-live buffer, 20s heartbeat, slow-client 1013 close, metrics, `useMatchStream` hook, 50-client benchmark | 65/65 unit + 50×30=1500 benchmark (`149cd74`) | **Done (`149cd74`)** |
| **3.3** | Realtime Correctness & Deployment Readiness | Fixed replay `inningsNumber` & full ball metadata, gap recovery + stale socket guards in `useMatchStream`, promoted `LiveMatchPreview` on `HomePage`, `docs/DEPLOYMENT.md` | 66/66 unit + 5/5 E2E + 1500/1500 WS benchmark, 0 vulns | **Done (`3d99779`)** |
| **4** | Predictions & Leaderboard (M4) | `shared/src/predictions.ts`, `prediction.repository.ts` (`FOR UPDATE` row lock, `23505` handling, set-based idempotent settlement), simulator lock/settle hooks, `/predictions`, `/predictions/me`, `/leaderboard`, non-ball WS events, `PredictionPanel` & `LeaderboardCard`, `docs/PREDICTIONS.md`, PostgreSQL concurrency + Playwright E2E + CI job | 80/80 unit + real PG concurrency + 6/6 E2E + 1500/1500 WS benchmark, 0 vulns | **Done (Phase 4.2 checkpoint)** |
| **2** | Database, Auth & Pure Cricket Engine | Supabase PostgreSQL SSL pool + migrations, `shared/cricket` pure scoring engine, signup/login/JWT/roles, admin guard | Unit tests for wides/no-balls/overs/RR + Supertest auth/RBAC tests | Pending |
| **3** | Live Simulator & Resilient WebSockets | 2.5s `demo` engine with monotonic `seq`, continuous looping, `/ws?matchId&since`, replay-to-live buffer, heartbeats, 50-client test | Zero gaps/duplicates across reconnects + 50 clients `<1s` latency | Pending |
| **4** | Predictions & Leaderboard | Over prediction API, DB unique constraints, server-side locking, 10/3/0 scoring, idempotent settlement, demo cycle isolation, leaderboard | Concurrent duplicate prevention + idempotent settlement tests | Pending |
| **5.1** | Fan Chat, Rate Limiting & AI Moderation (M5) | `@google/genai` shared provider + circuit breaker + retries, `moderation.service.ts` (EN/HI/Hinglish local rules + Gemini structured JSON + fail-closed `503`), `5/10s` sliding-window limiter, `chat.repository.ts`, `POST`/`GET /api/matches/:id/chat`, `chat_message` WS event, `FanChatPanel`, reconnect reconciliation fix (`reconnectCount`) | `88/88` unit + `test:integration` + `6/6` E2E + live Gemini smoke check | **Done (`f659bf2`)** |
| **5.2** | AI Commentary & Grounded Ask the Match (M6) | `AbortController` request cancellation + `responseJsonSchema`, `AiQuotaManager` (separate budgets), single-flight `AiCircuitBreaker`, async `commentary.service.ts` + `commentary.repository.ts`, `ask.service.ts` (English/Hinglish + Gemini intent classification + deterministic tool-calling + evidence + cache), `GET /commentary`, `POST /ask`, `commentary_ready` WS event, `AiCommentaryFeed` & `AskTheMatchPanel`, `docs/AI_EVALUATION.md` | `95/95` unit + `6/6` E2E + `1500/1500` WS benchmark + live Gemini checks | **Done (Phase 5.2.1 checkpoint)** |
| **6** | Mobile-First Frontend & UX Polish | Match centre UI, scoreboard, live feed, predictions, leaderboard, chat, Ask panel, light/dark themes, a11y, reconnect UX | Playwright mobile/desktop E2E + keyboard & screen-reader checks | Pending |
| **7** | Good-to-Have (G1 & G2) | Dual-instance Redis Pub/Sub + leader lock + PG recovery, AI innings summary (exact 3 grounded highlights) | Dual-instance failover test + schema-validated summary test | Pending |
| **8** | Bonus & Differentiating Features | Momentum graph, over timeline, catch-up summary, streaks, stat chips, replay, low-data mode, full scorecard, PWA, Web Push, Voice Ask | Verified per-feature without regressing M1–M7 | Pending |
| **9** | Deployment, Hardening & Walkthrough Prep | Single-origin Render deploy, Supabase prod SSL verification, smoke tests, uptime check plan through 31 Jan 2027, walkthrough prep | Live URL passing full smoke + WS reconnect checks | Pending |

## Daily Target Schedule (IST)

- **22 Dec:** Phases 1.1, 1.2, 2
- **23 Dec:** Phase 3 + start Phase 4
- **24 Dec:** Finish Phase 4 + Phase 5
- **25 Dec:** Phase 6 + verification
- **26 Dec:** Phase 7 + selected Phase 8 features + full test suite
- **27 Dec (before 6:00 PM IST):** Phase 9 deploy, end-to-end verification, README polish, walkthrough rehearsal
- **27 Dec (6:00 PM – 11:59 PM IST):** Buffer for bug fixes and final submission
