# krikbuzz-live
Real-time cricket match centre with AI-powered commentary, live predictions, fan chat and resilient WebSocket streaming.

---

## Project Status

- **Live Production URL:** https://krikbuzz-live-nip0.onrender.com (currently serving `da6571f`; CI run `51759896389` green)
- **Build status:** All mandatory (**M1–M7**), good-to-have (**G1–G2**), differentiating (**D1–D9** + flagship **Match Time Machine**), and bonus (**B1** offline PWA cold-start, **B2** Web Push infra with `web-push@4.0.0`, **B3** EN/HI Voice Ask) features implemented locally (GitHub HEAD `da6571f` + uncommitted reliability, AI-failover, and UX hardening pass — **not yet deployed**).
- **Verification (local, working tree):** `184/184` unit/API tests (`shared`: 25, `backend`: 129, `frontend`: 30) · `11/11` sequential Playwright E2E *(prior pass)* · live dual-browser offline reconnect E2E (`6.3s`, *prior pass*) · `60/60` concurrent `REPEATABLE READ` scorecard reads (`0` torn reads, *prior pass*) · Match Time Machine rollover invariance (`#7`→`#248`, *prior pass*) · live 2-instance Docker Redis test (`50` clients across `3021`/`3022`, `seq 511–516`, `0` missing/dup/out-of-order, cross-instance reconnect, shared `5/10s` rate limit, leader lease takeover, distributed AI quota, **distributed Cloudflare neuron budget**) · `test-commentary-recovery.mjs` (`0` dup claims, `lateFallbackBlocked: true`, `missing: 0`) · bounded live Cloudflare preflight (`npm run ai:cloudflare:preflight`: `authOk: true`, `schemaValid: true`, `342/147` tokens = `2.02059` neurons per 6-ball batch, `5809.61ms`) · `npm run audit` & `--omit=dev` (`0` vulnerabilities, *prior pass*).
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

- **Free-tier AI commentary quota:** At `2.5s` ticks (`34,560` balls/day), a `120 RPD` Gemini commentary budget covers max `~2.08%` with 6-ball batching (`5,640 RPD` shortfall before retries). The commentary-only 3-provider failover chain (`Gemini → Groq/OpenAI-compatible → Cloudflare Workers AI → deterministic fallback`) is implemented locally and disabled by default until enabled via env vars; with Cloudflare `@cf/ibm-granite/granite-4.0-h-micro` at our `8,500` neurons/day safety cap (15% margin below `10,000`), measured 6-ball usage (`2.02059` neurons/batch) projects `~25,236` balls/day (`~73.02%`) from Cloudflare alone (`~75.10%` combined with Gemini before retries/partial flushes/validator rejections). Deterministic fallbacks are explicitly labeled and never masquerade as AI output.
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
