# krikbuzz-live
Real-time cricket match centre with AI-powered commentary, live predictions, fan chat and resilient WebSocket streaming.

---

## Project Status

- [Open Krikbuzz Live](https://krikbuzz-live-nip0.onrender.com). The 26 December 2026 snapshot of `7ff1dda` showed Gemini and Groq enabled and Cloudflare disabled. The worker recorded 416 fallback lines and zero AI lines in that snapshot. Check [runtime diagnostics](https://krikbuzz-live-nip0.onrender.com/api/health/status) for current values.
- **Latest local verification (`feature/final-zero-cost-hardening`, `2026-12-27`):** `lint` / `format:check` / `typecheck` / `build` clean · **`243/243` single-worker Vitest** (`shared`: `40`, `backend`: `168`, `frontend`: `35`) · **`11/11` Playwright E2E** (`23.5s` in disposable copy) · **`70×4` concurrent `liveFirst` claim test** (`0` overlaps/short/mismatches) · **`551/551` template + `40/40` held-out eval** (`0` FP/FN, `300/300` fallback combos) · real-time 20-ball bounded drain (`20/20` fallback, `0` > 3s) · accelerated 500-ball drain (`498+2 pending → 500/500` fb in `1.03s`) · earlier real-time 500-ball soak (`seq 786–1285`, `1249.96s`, `0` > 3s, drift `-7.61ms`, final status of 2 snapshot-pending rows unknown) · `benchmark:ws` `50×30` (`1,500/1,500`, P99 `5.348ms`, max `5.682ms`) · Docker container + `caddy validate` verified (`367.77 MB`, graceful `SIGTERM` `372ms` exit `0`). *Not yet committed or deployed.*
- **Earlier public Render check (`da6571f`, read-only, `2026-12-26`):** `smoke-public.mjs` (`10 PASS, 0 FAIL, 1 UNVERIFIED`) · `verify-deployed-browser.mjs` (`9/9` across 7 viewports) · public `50×30` `wss://` (`1,500/1,500`, `0` defects, P99 `360.25ms`, `intervalsOver3000Ms: 0`) · reconnect (`10522→10527`, `0` gaps/dups) · historical `#5764` snapshot + Ask AI verified (`34/3`, `4.4 ov`, `direct_db`).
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
- **M3 — Resilient Native WebSockets:** `/ws?matchId=<id>&since=<seq>` with strictly contiguous gap recovery, live buffering during backfill, `replaySettleTimer`, heartbeat cleanup, clean `SIGTERM` close handshake, and 50/100-client local benchmarks (`1,500/1,500`, P99 `9.121ms`; `2,000/2,000`, P99 `47.649ms`, `0` defects).
- **M4 — Over Predictions & Leaderboard:** Transactional locking on first delivery (incl. wides/no-balls), set-based settlement (`10/3/0` pts), community distribution privacy until lock, cycle-isolated rank deltas, Top 3 podium, and Exact/Adj/Miss breakdown.
- **M5 — Fan Chat & AI Moderation:** `5/10s` sliding-window rate limiter, English/Hindi/Hinglish moderation, quick reaction chips sharing the same moderated write path, live wicket/boundary separators, and near-bottom scrolling.
- **M6 — Grounded AI Intelligence:** Durable commentary worker (`SKIP LOCKED`), quota-aware `generateForBatch()` (six deliveries per full request), and Ask the Match with English/Hinglish chips, copy/clear history, and clickable `#section-scorecard` evidence links.
- **G1 — Redis Pub/Sub Fan-Out:** Optional cross-instance WS bridge with origin echo filtering and graceful single-instance degradation when `REDIS_URL` is unset.
- **G2 — 3 Grounded Innings Highlights:** Post-commit allowlist-validated generator with `ON CONFLICT (innings_id) DO NOTHING`, dedicated `'summary'` quota budget, and non-ball `innings_summary_ready` WS broadcast.
- **D3 & D6 — Flagship Match Time Machine:** "What Did I Miss?" fixed `(fromSeq, throughSeq]` recap with cycle/innings splits links missed wickets straight to `/matches/:id/commentary?seq=N`, reconstructing the exact historical match state (`GET /api/matches/:id/snapshot?seq=N`), verified turning points, pinned `asOfSeq` Ask AI, public share links/PNG cards, and one-tap Return to live without losing the WebSocket session.
- **D7 / D8 / D9 — Diagnostics, Low-Data & Full Scorecard:** Optional compact diagnostics (no internal UUIDs), `6s`-throttled low-data mode, cycle-isolated batting/bowling tables cached by `{ cycleId, lastSeq }`, MCC reconciliation badge, fall of wickets, partnerships, match results, and Worm/Manhattan/Momentum SVG charts.
- **B1 / B2 / B3 — Bonus:** Offline PWA cold-start (`MatchLayout` mounts IndexedDB public scorecard when `/api/health` fails; `sw.js` `krikbuzz-shell-v5` precaches `/sw-assets.json` excluding `/api` & `/ws`), Web Push wicket alerts (`web-push@4.0.0` installed & adapter verified via ephemeral VAPID keys, allowlisted HTTPS services, ownership-scoped unsubscribe, bounded retry, `404`/`410` prune; requires `VAPID_*` keys over HTTPS for live device receipt), and EN/HI Voice Ask with offline Hinglish intents, editable transcript confirmation & optional TTS playback.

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

- **Commentary budget.** A 2.5-second simulator needs 5,760 full six-ball batches/day. The repo default `CLOUDFLARE_AI_RPD=1000` caps batch-6 traffic at 17.36% unless raised to `6000` in env, and even at `6000` RPD our **conservative** estimate for the current compacted prompt allows **`5,132` batches/day (`~89.1%` Cloudflare-only / `~91.18%` combined, `~63.93%` expected accepted at `70.11%` acceptance rate)** under the `8,500` neuron/day safety cap — see [AI Commentary](docs/AI_COMMENTARY.md) and `npm run ai:preflight`. Unusable lines receive labeled deterministic fallback.
- **Always-live hosting:** Application code cannot tick while a host container sleeps. Confirmed Render sleep gap `seq 9019→9020` (`59,646s`) requires upgrading to a non-sleeping hosting plan through **31 January 2027**.
- **Public mutations & hardware checks:** Public writes (`signup`, `prediction`, `chat 422/429`, `fan 403`) remain opt-in (`-AllowMutations`), and real-phone B2 push receipt / B3 voice microphone require consenting HTTPS hardware verification.

## Quickstart (Windows PowerShell)

```powershell
# Isolated local preview against Docker krikbuzz-postgres-test (AI disabled by default)
$env:PREVIEW_PORT="3029"; npm run preview:local
```

Or run full checks from the repository root:

```powershell
npm ci
npm run lint
npm run format:check
npm run typecheck
npm run test
npm run build
```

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

## Environment Setup (Templates Only)

Never commit real `.env` files or certificates:
- `backend/.env.example` → `backend/.env`
- `frontend/.env.example` → `frontend/.env`

## License

See [LICENSE](./LICENSE).
