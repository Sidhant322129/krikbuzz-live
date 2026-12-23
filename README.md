# krikbuzz-live
Real-time cricket match centre with AI-powered commentary, live predictions, fan chat and resilient WebSocket streaming.

---

## Project Status

- **Build status:** All mandatory (**M1–M7**), good-to-have (**G1–G2**), differentiating (**D3**, **D9**), and bonus (**B1** PWA manifest, **B3** Voice Ask) features implemented and verified on `main`.
- **Verification:** `111/111` unit/API tests · `7/7` Playwright E2E · live dual-browser offline reconnect E2E · live 2-instance Docker Redis Pub/Sub · real PostgreSQL concurrency & MCC reconciliation · **20/20** consecutive green GitHub Actions CI runs.
- **Deployment:** Single public origin ready on Render (pending external Render Web Service creation — see [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)).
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
- **M3 — Resilient Native WebSockets:** `/ws?matchId=<id>&since=<seq>` with strictly contiguous gap recovery, live buffering during backfill, `replaySettleTimer`, heartbeat cleanup, and 50-client local benchmark (`1,500/1,500`, `0` gaps/duplicates, `7.5ms` max local latency).
- **M4 — Over Predictions & Leaderboard:** Transactional locking on first delivery (incl. wides/no-balls), set-based settlement (`10/3/0` pts), community distribution privacy until lock, cycle-isolated rank deltas, Top 3 podium, and Exact/Adj/Miss breakdown.
- **M5 — Fan Chat & AI Moderation:** `5/10s` sliding-window rate limiter, English/Hindi/Hinglish moderation, quick reaction chips sharing the same moderated write path, live wicket/boundary separators, and near-bottom scrolling.
- **M6 — Grounded AI Intelligence:** Durable commentary worker (`SKIP LOCKED`), quota-aware `generateForBatch()` (6× free-tier coverage gain; honest ceiling documented at `2.08%` for 6-ball batching on free tier), and Ask the Match with English/Hinglish chips, copy/clear history, and clickable `#section-scorecard` evidence links.
- **G1 — Redis Pub/Sub Fan-Out:** Optional cross-instance WS bridge with origin echo filtering and graceful single-instance degradation when `REDIS_URL` is unset.
- **G2 — 3 Grounded Innings Highlights:** Post-commit allowlist-validated generator with `ON CONFLICT (innings_id) DO NOTHING`, dedicated `'summary'` quota budget, and non-ball `innings_summary_ready` WS broadcast.
- **D3 — "What Did I Miss?" Replay Catch-Up:** Fixed `(fromSeq, throughSeq]` high-water mark, cross-cycle/innings segments, optional-auth private settlements, deduped single banner on real reconnect, and return-to-live controls.
- **D9 — Full Scorecard & Analytics:** Cycle-isolated batting/bowling tables cached by `{ cycleId, lastSeq }`, MCC reconciliation badge, fall of wickets, partnerships, match results, plus zero-dependency Worm & Manhattan SVG charts.
- **B1 / B3 — Bonus:** Installable PWA manifest + SVG icon and browser Web Speech API Voice Ask button.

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
