# Test Plan — Krikbuzz Live

## 1. Testing Layers

| Layer | Tooling | Purpose |
| --- | --- | --- |
| **Pure Unit Tests** | Vitest | Cricket scoring engine (wides, no-balls, wickets, overs, RR, match transitions), prediction bucket scoring (10/3/0), prompt sanitization, schema validation |
| **API Integration Tests** | Vitest + Supertest | Exact API contract verification, auth/RBAC (401/403, role escalation prevention), prediction locking & duplicate prevention, chat rate limit (5/10s) & moderation (422), Ask groundedness & refusal |
| **WebSocket Integration Tests** | Vitest + `ws` | Match-scoped broadcasts, monotonic `seq`, reconnect with `since=<seq>`, replay-to-live ordering, zero gaps/duplicates, heartbeat cleanup |
| **Concurrency & Load Tests** | Node script / Vitest + `ws` | 50 simultaneous WS clients receiving deliveries `<1s` latency; concurrent duplicate prediction POSTs hitting DB unique constraint |
| **AI Resilience Tests** | Vitest (mocked SDK) | Timeout handling, HTTP 429 quota exhaustion fallback, separation of `ai` vs `fallback` labels, prompt-injection resistance, future-delivery leak prevention |
| **Multi-Instance Tests (G1)** | Dual Node processes + Redis | Redis Pub/Sub cross-instance fan-out, single active simulator lock, zero duplicate `seq`, automatic failover on crash |
| **End-to-End & UI Tests** | Playwright | Mobile & desktop viewports, signup/login, live scoreboard updates, prediction flow, chat XSS escaping, light/dark themes, keyboard navigation, reconnect UX |

## 2. Phase Exit Gates

- **No phase is complete** until its targeted automated tests pass and actual command outputs are recorded.
- Never mock away the boundary being verified (e.g., DB uniqueness and `seq` monotonicity must be tested against real PostgreSQL).
- CI (`.github/workflows/`) will run typecheck, lint, unit tests, and build on every push and pull request.

## 3. Critical Edge Cases Checklist

- Wide on ball 5 does not advance legal ball count; runs still count to team total and over total.
- No-ball + boundary adds `5` runs and does not advance legal ball count.
- Server restarts mid-over: resumes with exact score and strictly increasing `seq`.
- `demo` match finishes and loops: `seq` keeps increasing; old predictions from previous cycle do not collide with new cycle.
- Client connects with stale `since=<seq>` while a live ball fires mid-replay: buffer ensures ascending order with zero duplicates and zero gaps.
- Non-admin calls `POST /api/matches/:id/simulate`: returns `403 Forbidden`.
- Signup payload includes `role: "admin"`: ignored; created user has `role: "fan"`.
- Gemini returns 429 / times out / malformed JSON: live feed is unaffected; commentary falls back cleanly with `commentarySource: "fallback"`.
- Fan asks about a future over or a player not in the match: AI refuses without hallucinating.
- Fan posts prompt-injection text in chat or `/ask`: treated strictly as untrusted user data.
