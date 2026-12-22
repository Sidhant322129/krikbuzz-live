# Phase 3.3 Verification Report — Realtime Correctness Hardening & Deployment Readiness

**Date (IST):** 2026-12-22
**Status:** Verified locally; **not committed, pushed, or deployed**. Migration `003` was **not** applied.

---

## 1. Root Causes Found & Fixed

1. **Hardcoded `inningsNumber: 1` on replay:**
   - **Root cause:** `serializeBallToWsMessage()` in `backend/src/realtime/replay-coordinator.ts` hardcoded `inningsNumber: 1` and omitted `secondaryExtraType`, `secondaryExtraRuns`, `boundaryType`, and `freeHitDelivery`.
   - **Fix:** Joined `innings` in `getBallsRange()` / `getBallsSince()` inside [match.repository.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/repositories/match.repository.ts) and emitted all real fields in [replay-coordinator.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/realtime/replay-coordinator.ts). Covered by new 2nd-innings replay test in [websocket.test.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/tests/websocket.test.ts).
2. **Initial `since=0` race & gap recovery:**
   - **Root cause:** `useMatchStream` opened `/ws?matchId=demo&since=0` before the scorecard snapshot loaded and did not backfill forward gaps (`seq > lastSeq + 1`).
   - **Fix:** `useMatchStream(matchId, initialSince: number | null)` in [useMatchStream.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/frontend/src/hooks/useMatchStream.ts) waits until `snapshot.lastSeq` loads, guards stale socket callbacks via `socketGenRef`, enforces a single active reconnect timer, ignores duplicates/out-of-order deliveries, and backfills forward gaps via `GET /api/matches/:id/balls?since=` before advancing the cursor.
3. **Outdated homepage placeholders:**
   - Promoted [LiveMatchPreview.tsx](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/frontend/src/components/LiveMatchPreview.tsx) to the primary hero view in [HomePage.tsx](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/frontend/src/pages/HomePage.tsx) and removed `"Foundation Ready"`, `"Phase 1.2"`, `"Phase 2.2"`, and `"Planned Modules"` cards.
4. **Deployment documentation:** Created [docs/DEPLOYMENT.md](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/docs/DEPLOYMENT.md) covering Render build/start commands, single-origin routing, strict TLS CA setup, and required env vars (no real credentials).

## 2. Verification Results

| Check | Exit | Actual Result |
| --- | --- | --- |
| `npm run lint` | `0` | 0 errors, 0 warnings |
| `npm run typecheck` | `0` | `shared`, `backend`, `frontend` passed strict TypeScript |
| `npm run format:check` | `0` | All matched files match Prettier |
| `npm run test` | `0` | **66/66 passed** (`shared`: 17, `backend`: 44, `frontend`: 5) |
| `npm run build` | `0` | Built `shared/dist`, `backend/dist`, `frontend/dist` |
| `npm audit` & `npm audit --omit=dev` | `0` | **`found 0 vulnerabilities`** |
| `npm run benchmark:ws` | `0` | **`1500/1500`**, `0` missing/dup/out-of-order, mean **`4.444 ms`**, P99 **`8.609 ms`**, max **`9.195 ms`**, `0` > `1000 ms` |
| `npx playwright test` | `0` | **5/5 passed** (7.7s) — live dark/light desktop & 375px mobile screenshots visually inspected |

## 3. Suggested Logical Commit Message (Not Committed Yet)
```text
fix: preserve innings metadata on replay, harden stream sync and promote live scoreboard
```
