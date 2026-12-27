# krikbuzz-live
Real-time cricket match centre with AI-powered commentary, live predictions, fan chat and resilient WebSocket streaming.

---

## Live Demo and Test Logins

- **Live app:** https://krikbuzz-live-nip0.onrender.com (match id `demo`). The free host can take about a minute to wake if idle.
- **Test fan:** `demo.fan@krikbuzz.test` / `KrikbuzzDemo@2026` (disposable account, `fan` role only). You can also sign up with your own email.
- **Admin:** no public credentials. `POST /api/matches/demo/simulate` returns `403` for fans.

## Feature Status

| Item | Status | Notes |
| --- | --- | --- |
| M1 Auth and roles | Done | JWT, bcrypt, server-side `fan`/`admin` checks |
| M2 Live feed and scorecard | Done | Sequenced balls in PostgreSQL, legal-ball overs |
| M3 Realtime and replay | Done | `/ws?matchId=demo&since=<seq>`, ordered replay before live |
| M4 Predictions and leaderboard | Done | Locks on first delivery, 10/3/0 scoring |
| M5 Fan chat | Done | 5 messages per 10 s, moderation (`422`); returns `503` if the moderator is unavailable |
| M6 Commentary and Ask | Done | Commentary uses labelled template lines when AI quota runs out |
| M7 Product quality | Done | Mobile-first UI, loading/empty/error states, dark and light themes |
| G1 Redis Pub/Sub | Done | Tested with two local instances; needs `REDIS_URL` |
| G2 Innings summary | Done | 3 highlights per innings |
| Bonus: offline PWA | Done | Cached scorecard |
| Bonus: voice Ask | Implemented | Depends on browser speech support |
| Bonus: wicket push | Partial | Needs VAPID keys; receipt on a real device not verified |

## Local Setup (Windows PowerShell)

Needs Node 22+, npm 10+ and Docker (or any PostgreSQL 16+).

```powershell
git clone https://github.com/Sidhant322129/krikbuzz-live.git
cd krikbuzz-live
npm ci
docker run -d --name krikbuzz-db -e POSTGRES_PASSWORD=localdev -p 5432:5432 postgres:17
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
```

Edit `backend/.env`:

- `DATABASE_URL=postgresql://postgres:localdev@localhost:5432/postgres`
- `JWT_SECRET=` any random string of 32+ characters
- Leave `SUPABASE_CA_CERT_PATH=` and `REDIS_URL=` empty for a local single instance
- Set `GEMINI_API_KEY` for chat and AI commentary, or set `AI_ENABLED=false` (chat then returns `503`)

```powershell
npm run build
npm run db:migrate -w @krikbuzz/backend
npm run db:seed -w @krikbuzz/backend
npm run dev
```

Open http://localhost:5173.

## Checks

```powershell
npm run lint
npm run format:check
npm run typecheck
npm run test
npm run build
```

On 27 December 2026, all five passed on `main`, with 225 tests (28 shared, 163 backend, 34 frontend).

## AI Usage

AI assistants (Antigravity with Gemini, Codex, and Claude) were used to scaffold, write, review and document code. The chronological record is in [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md).

## Verification History

- **Local verification on 26 December.** All 197 unit and API tests passed (25 shared, 142 backend, 30 frontend). The isolated two-instance Redis test delivered six events to each of 50 clients without gaps, duplicates or out-of-order frames. Distributed Cloudflare budgeting and commentary recovery passed.
- **Cloudflare live probe from a local machine.** The two `keyed-v2` requests each returned six accepted lines for the same six synthetic deliveries. Daily production coverage is unverified.
- **Verification (public Render `da6571f`, read-only, `2026-12-26`):** `smoke-public.mjs` (`10 PASS, 0 FAIL, 1 UNVERIFIED` read-only) · `verify-deployed-browser.mjs` (`9/9 PASS` across `320, 360, 390, 430, 768, 1024, 1440px` × 11 routes, `#10114` `168/10` with `1` WS intact, offline PWA `12` assets & `0` `/api` cached) · public `50×30` `wss://` benchmark (`seq 10132–10161`: **`1,500/1,500`**, `0` missing/dup/disorder/gaps, P50 `76.25ms`, P95 `89.25ms`, P99 `360.25ms`, max raw `361.25ms`, `upperBoundMaxMs: 556.5ms`, `intervalsOver3000Ms: 0`) · public `12s` reconnect (`10522→10527`, `5` replayed matched REST, `2` live frames, `0` gaps/dups) · historical `#5764` snapshot + Ask AI verified (`34/3`, `4.4 ov`, `direct_db`).
- **Repository compliance:** Created `2026-12-21T19:10:37Z` (`22 Dec 2026, 00:40 IST` — after the `21 Dec 2026, 00:00 IST` start rule), `PUBLIC`.
- **Deployment:** Single public origin live on Render at https://krikbuzz-live-nip0.onrender.com (note: Render free-instance sleep caused a confirmed `16h 34m 06s` gap between `seq 9019` and `9020` — see [docs/PRODUCTION_READINESS.md](./docs/PRODUCTION_READINESS.md) and [docs/OPERATIONS_RUNBOOK.md](./docs/OPERATIONS_RUNBOOK.md)).
- **Target submission:** 27 December 2026 (internal: 6:00 PM IST; final: 11:59 PM IST) · operational target through 31 January 2027.

## System Architecture

```mermaid
flowchart LR
  Browser["React 19 + TS + Tailwind<br/>(PWA, Voice Ask, Worm/Manhattan SVG)"] -->|HTTPS REST /api/*| Express["Node 22 + Express 5<br/>Single Public Origin"]
  Browser <-->|WSS /ws?matchId&since| WS["Native WebSocket (ws)<br/>Contiguous Replay & Live Fan-Out"]
  Express --> PG["PostgreSQL (Supabase / Docker)<br/>Source of Truth + FOR UPDATE"]
  WS --> PG
  Express --> AI["Gemini SDK (@google/genai)<br/>Quota Manager + Circuit Breaker + AbortController"]
  WS <--> Redis["Optional Redis Pub/Sub (G1)<br/>Echo-Filtered Multi-Instance Fan-Out"]
  Express --> Engine["@krikbuzz/shared<br/>Pure Deterministic Cricket Engine & Scorecard"]
```

## Implemented Highlights

- **M1 — Auth & RBAC:** JWT (`HS256`), `bcryptjs`, parameterized SQL, strict Zod validation, server-side `fan`/`admin` RBAC, auth rate limiting, `/login` & `/signup` UI.
- **M2 — Deterministic Cricket Engine & Always-Live Simulator:** Pure MCC-compliant scoring engine in `shared/src/cricket/` (free hits, combined `no_ball + bye/leg_bye`, run-outs, strike rotation, replay) + 2.5s autonomous simulator with `SELECT ... FOR UPDATE` & safe `MAX(cycle_number)+1` demo rollover.
- **M3 — Resilient Native WebSockets:** `/ws?matchId=<id>&since=<seq>` with strictly contiguous gap recovery, live buffering during backfill, `replaySettleTimer`, heartbeat cleanup, and 50-client local benchmark (`1,500/1,500`, `0` gaps/duplicates, P99 `5.688ms`, `5.972ms` max local latency).
- **M4 — Over Predictions & Leaderboard:** Transactional locking on first delivery (incl. wides/no-balls), set-based settlement (`10/3/0` pts), community distribution privacy until lock, cycle-isolated rank deltas, Top 3 podium, and Exact/Adj/Miss breakdown.
- **M5 — Fan Chat & AI Moderation:** `5/10s` sliding-window rate limiter, English/Hindi/Hinglish moderation, quick reaction chips sharing the same moderated write path, live wicket/boundary separators, and near-bottom scrolling.
- **M6 — Grounded AI Intelligence:** Durable commentary worker (`SKIP LOCKED`), quota-aware `generateForBatch()` (six deliveries per full request), and Ask the Match with English/Hinglish chips, copy/clear history, and clickable `#section-scorecard` evidence links.
- **G1 — Redis Pub/Sub Fan-Out:** Optional cross-instance WS bridge with origin echo filtering and graceful single-instance degradation when `REDIS_URL` is unset.
- **G2 — 3 Grounded Innings Highlights:** Post-commit allowlist-validated generator with `ON CONFLICT (innings_id) DO NOTHING`, dedicated `'summary'` quota budget, and non-ball `innings_summary_ready` WS broadcast.
- **D3 & D6 — Flagship Match Time Machine:** "What Did I Miss?" fixed `(fromSeq, throughSeq]` recap with cycle/innings splits links missed wickets straight to `/matches/:id/commentary?seq=N`, reconstructing the exact historical match state (`GET /api/matches/:id/snapshot?seq=N`), verified turning points, pinned `asOfSeq` Ask AI, public share links/PNG cards, and one-tap Return to live without losing the WebSocket session.
- **D7 / D8 / D9 — Diagnostics, Low-Data & Full Scorecard:** Optional compact diagnostics (no internal UUIDs), `6s`-throttled low-data mode, cycle-isolated batting/bowling tables cached by `{ cycleId, lastSeq }`, MCC reconciliation badge, fall of wickets, partnerships, match results, and Worm/Manhattan/Momentum SVG charts.
- **B1 / B2 / B3 — Bonus:** Offline PWA cold-start (`MatchLayout` mounts IndexedDB public scorecard when `/api/health` fails; `sw.js` `krikbuzz-shell-v4` precaches `/sw-assets.json` excluding `/api` & `/ws`), Web Push wicket alerts (`web-push@4.0.0` installed & adapter verified via ephemeral VAPID keys, allowlisted HTTPS services, ownership-scoped unsubscribe, bounded retry, `404`/`410` prune; requires `VAPID_*` keys over HTTPS for live device receipt), and EN/HI Voice Ask with offline Hinglish intents, editable transcript confirmation & optional TTS playback.

## Safe Evaluator Access & API Contract

Evaluators can sign up as a disposable `fan` account via `/signup` or `POST /api/auth/signup` (server-side RBAC always assigns `fan`; admin privileges cannot be self-granted). Never commit or publish real admin credentials.

Core endpoints verified locally and covered by [scripts/smoke-public.mjs](./scripts/smoke-public.mjs):
- `GET /api/health` → `{"status":"ok"}`, `GET /api/time` → `{ serverTimeMs }`
- `POST /api/auth/signup`, `POST /api/auth/login` → `{ token, user }`
- `GET /api/matches`, `GET /api/matches/demo/balls?since=<seq>`, `GET /api/matches/demo/snapshot?seq=<seq>`
- `WS /ws?matchId=demo&since=<seq>` → `{ type: "ball", seq: <increasingInteger>, ... }`
- `POST /api/matches/demo/predictions` (`"0-5" | "6-10" | "11+"`), `GET /api/matches/demo/leaderboard`
- `POST /api/matches/demo/chat`, `POST /api/matches/demo/ask` (optional `asOfSeq`), `POST /api/matches/demo/simulate` (admin only)

## Honest Limitations

- **Commentary budget.** A 2.5-second simulator needs 5,760 full six-ball batches per day. The latest Granite test projects enough capacity at 6,000 requests and 8,500 neurons per day if the sample holds. [Review assumptions and measurement](docs/AI_COMMENTARY.md) before reporting coverage. Unusable lines receive labeled deterministic fallback.
- **Always-live hosting:** Application code cannot tick while a host container sleeps. Confirmed Render sleep gap `seq 9019→9020` (`59,646s`) requires upgrading to a non-sleeping hosting plan through **31 January 2027**.
- **Public mutations & hardware checks:** Public writes (`signup`, `prediction`, `chat 422/429`, `fan 403`) remain opt-in (`-AllowMutations`), and real-phone B2 push receipt / B3 voice microphone require consenting HTTPS hardware verification.

## Documentation

- [docs/OPERATIONS_RUNBOOK.md](./docs/OPERATIONS_RUNBOOK.md) — Monitoring, incident recovery & uptime plan through 31 Jan 2027
- [docs/INTERVIEW_WALKTHROUGH.md](./docs/INTERVIEW_WALKTHROUGH.md) — Technical walkthrough cheat-sheet & Q&A
- [docs/REMAINING_WORK.md](./docs/REMAINING_WORK.md) — Verified traceability matrix
- [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) — Render single-origin deployment checklist (env var names only)
- [AGENTS.md](./AGENTS.md) — Engineering rules, API contract, and security guardrails
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design & folder layout
- [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) — Requirements traceability (M1–M7, G1–G2, D1–D9, B1–B3)
- [docs/TEST_PLAN.md](./docs/TEST_PLAN.md) — Verification matrix & gates
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) — Transparent log of AI-assisted work

## License

See [LICENSE](./LICENSE).
