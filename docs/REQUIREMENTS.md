# Requirements Specification — Krikbuzz Live

This document enumerates every mandatory, good-to-have, bonus, and differentiating requirement, the exact API contract, and the Requirements Traceability Matrix (RTM).

---

## 1. Exact Required API Contract

| Method / Protocol | Path | Request | Response / Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | — | `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | `{ email, password, name }` | `{ token, user }` (role always forced to `fan`) |
| `POST` | `/api/auth/login` | `{ email, password }` | `{ token, user }` |
| `GET` | `/api/matches` | Optional auth | List of matches with summary state |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Query `since` (default `0`) | `{ balls: [...] }` ordered by `seq ASC` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Query `matchId`, optional `since` | Every delivery frame: `{ type: "ball", seq: <increasingInteger>, ... }` |
| `POST` | `/api/matches/:id/predictions` | Bearer token; `{ innings, over, bucket }` | `bucket` in `"0-5" \| "6-10" \| "11+"` |
| `GET` | `/api/matches/:id/leaderboard` | — | Ranked leaderboard entries |
| `POST` | `/api/matches/:id/chat` | Bearer token; `{ text }` | `201` on publish; `422` for abusive content; `429` if >5 msgs / 10s |
| `POST` | `/api/matches/:id/ask` | `{ question }` | `{ answer, ... }` (grounded in stored stats only) |
| `POST` | `/api/matches/:id/simulate` | Bearer token (Admin only) | Triggers/advances simulation; `403` for non-admin |

---

## 2. Mandatory Requirements (M1–M7)

### M1 — Authentication & Authorization
- **M1.1:** Signup (`POST /api/auth/signup`) and login (`POST /api/auth/login`).
- **M1.2:** Distinct `fan` and `admin` roles.
- **M1.3:** Server-enforced authorization middleware using JWT Bearer tokens.
- **M1.4:** Secure password hashing with `bcryptjs`.
- **M1.5:** Prevent role escalation (ignore client-supplied `role` on signup; admin seeded server-side only).

### M2 — Live Cricket Engine
- **M2.1:** Persistent, monotonically sequenced deliveries (`seq` integer).
- **M2.2:** Always-live match with ID `demo`.
- **M2.3:** Generate one delivery every 2.5 seconds.
- **M2.4:** Loop demo matches continuously across match cycles (`cycleNumber` / `matchCycleId`).
- **M2.5:** Never reset delivery `seq` numbers across restarts or loops.
- **M2.6:** Correct calculation of runs, wickets, legal balls, overs (e.g. `4.3`), and run rate.
- **M2.7:** Correct handling of extras: wides and no-balls add runs without consuming a legal ball of the over.
- **M2.8:** Persist full match and delivery state across server restarts in PostgreSQL.

### M3 — Realtime WebSockets
- **M3.1:** Match-specific subscriptions via `/ws?matchId=<id>&since=<seq>`.
- **M3.2:** Broadcast each new delivery to every connected subscriber for that match.
- **M3.3:** Target `< 1s` end-to-end delivery latency.
- **M3.4:** Support at least 50 simultaneous connected clients per match.
- **M3.5:** Reconnect using the client's last received `seq`.
- **M3.6:** Replay missed deliveries strictly in ascending `seq` order.
- **M3.7:** Prevent gaps and duplicate deliveries on the client and server.
- **M3.8:** Handle replay-to-live transition safely (buffer live events during replay, deduplicate by `seq`, then flush in order).
- **M3.9:** Heartbeats (ping/pong) and clean teardown of stale connections.

### M4 — Predictions & Leaderboard
- **M4.1:** Allow fans to predict before the target over begins.
- **M4.2:** Enforce one prediction per fan per over (within a match cycle and innings).
- **M4.3:** Server-side locking once the target over starts (or has already completed).
- **M4.4:** Database uniqueness constraint preventing duplicate predictions under concurrent requests.
- **M4.5:** Scoring rules: `10` points for exact bucket match, `3` points for adjacent bucket, `0` otherwise.
- **M4.6:** Idempotent settlement (settling an over multiple times never double-awards points).
- **M4.7:** Live leaderboard endpoint and UI updates.
- **M4.8:** Handle repeated `demo` match loops cleanly without key collisions (scope predictions by `match_cycle` or cycle ID).

### M5 — Fan Chat
- **M5.1:** Realtime, match-specific fan chat over WebSocket.
- **M5.2:** Persist chat messages in PostgreSQL.
- **M5.3:** Rate limit to a maximum of `5` messages per `10` seconds per user.
- **M5.4:** AI moderation via Gemini before persisting/broadcasting.
- **M5.5:** Return HTTP `422` for abusive or policy-violating messages.
- **M5.6:** Strict Zod input validation and XSS-safe rendering (escape/never use `dangerouslySetInnerHTML`).

### M6 — AI Capabilities (Google Gemini)
- **M6.1:** Generate one AI commentary line per delivery (grounded strictly in delivery data).
- **M6.2:** Commentary generation is asynchronous and never blocks the scoreboard or live WebSocket feed.
- **M6.3:** Gracefully handle API quota limits, timeouts, and provider failures.
- **M6.4:** Explicitly distinguish real AI-generated output from fallback template text (e.g., `commentarySource: "ai" | "fallback"`).
- **M6.5:** *Ask the Match* endpoint answers strictly using stored PostgreSQL statistics.
- **M6.6:** Never invent scores, statistics, events, or players.
- **M6.7:** Refuse unsupported or out-of-scope questions politely.
- **M6.8:** Protect against prompt injection (system instructions, strict JSON/structured outputs, tool/context boundaries, input sanitization).
- **M6.9:** Investigate and implement quota-aware commentary batching (with per-delivery mapping).
- **M6.10:** Never expose future or unbowled deliveries to fans or AI context.

### M7 — Product Quality & UX
- **M7.1:** Mobile-first responsive layout (phone, tablet, desktop).
- **M7.2:** Clear loading, empty, and error states for every view.
- **M7.3:** Full keyboard accessibility (focus rings, logical tab order, accessible dialogs/controls).
- **M7.4:** Screen-reader support (`aria-live` polite score updates, labels, semantic HTML).
- **M7.5:** Clean, professional typography and visual hierarchy.
- **M7.6:** Light and dark themes with persisted preference.
- **M7.7:** Fast, transparent reconnect experience with status indicator.

---

## 3. Good-to-Have Requirements (G1–G2)

### G1 — Multi-Instance Resilience
- **G1.1:** Support running two backend instances simultaneously.
- **G1.2:** Synchronize delivery and chat broadcasts across instances via Redis Pub/Sub.
- **G1.3:** Elect a single active simulator using a Redis distributed lock with TTL and renewal.
- **G1.4:** Prevent duplicate deliveries via PostgreSQL unique constraints (`(match_id, seq)`) and lock fencing.
- **G1.5:** Recover automatically from PostgreSQL if the active instance crashes or restarts.

### G2 — AI Innings Summary
- **G2.1:** Generate an AI innings summary when an innings completes.
- **G2.2:** Output exactly three grounded highlights backed by stored statistics.

---

## 4. Bonus Features (After Core Verification)

- **B1:** PWA manifest and service worker with offline last-known scorecard.
- **B2:** Web Push wicket notifications.
- **B3:** Voice *Ask the Match* (Web Speech API input with graceful fallback).

---

## 5. Differentiating Features (Planned, Post-Core)

- **D1:** Match momentum graph (Recharts).
- **D2:** Interactive over-by-over timeline.
- **D3:** Reconnection catch-up summary ("You missed 4 balls: 1 wicket, 12 runs").
- **D4:** Prediction accuracy percentage and active streaks.
- **D5:** AI answers displaying supporting statistics chips/tables.
- **D6:** Match event replay scrubber.
- **D7:** Live connection status indicator (Live / Reconnecting / Catching up / Offline).
- **D8:** Accessible low-data mode.
- **D9:** Full scorecard with batting and bowling details.

---

## 6. Requirements Traceability Matrix (RTM)

| Req ID | Summary | Planned Module(s) | Verification Method | Target Phase |
| --- | --- | --- | --- | --- |
| M1.1–M1.5 | Auth, roles, hashing, anti-escalation | `backend/src/modules/auth/`, `backend/src/middleware/auth.ts`, `frontend/src/features/auth/` | Unit + Supertest API tests (401/403/role escalation) | Phase 2 |
| M2.1–M2.8 | Pure cricket engine, `demo` loop, monotonic `seq`, extras, persistence | `shared/src/cricket/`, `backend/src/modules/engine/`, PostgreSQL `matches` & `balls` | Pure Vitest unit tests + restart persistence test | Phase 2–3 |
| M3.1–M3.9 | Match WS, `<1s` latency, 50 clients, replay-to-live, heartbeats | `backend/src/ws/`, `frontend/src/lib/wsClient.ts` | WS integration tests + 50-client concurrency test | Phase 3 |
| M4.1–M4.8 | Over predictions, lock, DB unique, 10/3/0 scoring, idempotent settle, demo cycles | `backend/src/modules/predictions/`, `frontend/src/features/predictions/` | Unit + Supertest concurrency & idempotency tests | Phase 4 |
| M5.1–M5.6 | Realtime chat, persistence, 5/10s limit, AI moderation (422), XSS safety | `backend/src/modules/chat/`, `backend/src/modules/ai/`, `frontend/src/features/chat/` | Supertest rate-limit/422 tests + Playwright XSS check | Phase 5 |
| M6.1–M6.10 | Gemini commentary, non-blocking, fallback label, grounded Ask, anti-injection, batching | `backend/src/modules/ai/`, `backend/src/modules/ask/`, `frontend/src/features/ask/` | Mocked AI unit tests + timeout/quota fallback + prompt-injection suite | Phase 5 |
| M7.1–M7.7 | Mobile-first UI, states, a11y, themes, reconnect UX | `frontend/src/components/`, `frontend/src/features/` | Playwright E2E (mobile/desktop viewports, theme, keyboard) | Phase 6 |
| G1.1–G1.5 | 2 instances, Redis Pub/Sub, leader lock, dedup, PG recovery | `backend/src/infra/redis.ts`, `backend/src/modules/engine/leaderLock.ts` | Dual-instance integration test + kill/failover test | Phase 7 |
| G2.1–G2.2 | AI innings summary with exactly 3 grounded highlights | `backend/src/modules/ai/summary.ts` | Schema validation + groundedness test | Phase 7 |
| B1–B3 | PWA offline scorecard, Web Push wickets, Voice Ask | `frontend/public/`, `frontend/src/features/pwa/`, `voice/` | Manual + Playwright offline check | Phase 8 |
| D1–D9 | Momentum graph, timeline, catch-up, streaks, stat chips, replay, low-data, scorecard | `frontend/src/features/` | Component tests + Playwright visual checks | Phase 8 |
