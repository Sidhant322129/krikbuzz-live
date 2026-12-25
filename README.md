# krikbuzz-live
Real-time cricket match centre with AI-powered commentary, live predictions, fan chat and resilient WebSocket streaming.

---

## Project Status

- **Build status:** All mandatory (**M1–M7**), good-to-have (**G1–G2**), differentiating (**D1–D9** + flagship **Match Time Machine**), and bonus (**B1** offline PWA cold-start, **B2** Web Push infra with `web-push@4.0.0` installed, **B3** EN/HI Voice Ask) features implemented locally (GitHub HEAD `112e79c` + uncommitted final pre-deployment engineering pass).
- **Verification (local):** `161/161` unit/API tests (`shared`: 25, `backend`: 106, `frontend`: 30) · `11/11` sequential Playwright E2E (incl. `navigation.spec.ts` + `offline-pwa.spec.ts`) · live dual-browser offline reconnect E2E (`6.3s`) · `60/60` concurrent `REPEATABLE READ` scorecard reads (`0` torn reads) · Match Time Machine rollover invariance (`#7` unchanged across innings & cycle rollover to `#263`) + live missed-wicket browser check (`#550`, `120/4`, `1` WS kept alive) · live 2-instance Docker Redis test (`50` clients across `3021`/`3022`, `0` missing/dup/out-of-order, cross-instance reconnect, shared `5/10s` rate limit, leader lease takeover, distributed AI quota) · local `50×30` WS benchmark (`1,500/1,500`, P99 `5.688ms`, `max 5.972ms`) · clean isolated `smoke-public.mjs` (`10 PASS, 0 FAIL, 1 UNVERIFIED`) & `krikbuzz-links.mjs` (`0` issues) · measured low-data mode (`-46.7%` API reqs, `-54.9%` API bytes, `-9.3%` total bytes over `12s`) · `npm audit --omit=dev` (`0` vulnerabilities).
- **Repository compliance:** Created `2026-12-21T19:10:37Z` (`22 Dec 2026, 00:40 IST` — after the `21 Dec 2026, 00:00 IST` start rule), `PUBLIC`, `63` commits.
- **Deployment:** Single public origin ready on Render (pending external Render Web Service creation — see [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) and [docs/OPERATIONS_RUNBOOK.md](./docs/OPERATIONS_RUNBOOK.md)).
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
- **M6 — Grounded AI Intelligence:** Durable commentary worker (`SKIP LOCKED`), quota-aware `generateForBatch()` (6× free-tier coverage gain; honest ceiling documented at `2.08%` for 6-ball batching on free tier), and Ask the Match with English/Hinglish chips, copy/clear history, and clickable `#section-scorecard` evidence links.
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

- **Free-tier Gemini commentary quota:** At `2.5s` ticks (`34,560` balls/day), a `120 RPD` commentary budget covers `~0.35%` unbatched or `~2.08%` with 6-ball batching. Deterministic fallbacks are explicitly labeled and never masquerade as AI output.
- **Public deployment pending:** Local benchmarks are not substitutes for public `wss://` verification on Render.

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
