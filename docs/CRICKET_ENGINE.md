# Pure Cricket Scoring Engine (`@krikbuzz/shared`)

Location: `shared/src/cricket/`
Zero dependencies on Express, PostgreSQL, Redis, WebSockets, Gemini, `Math.random()`, or `Date.now()`.

## 1. Public API

- `createMatchState(input)` — initializes a configurable limited-overs `MatchState` (defaults to T20: 20 overs, 6 legal balls/over, 10 wickets, max 4 overs/bowler).
- `applyDelivery(previousState, delivery)` → `{ state, events }` — pure, immutable state transition.
- `replayDeliveries(initialState, orderedDeliveries, options?)` → `{ state, events }` — deterministic recovery with optional contiguous `seq` gap/duplicate detection.
- Statistics & prediction helpers: `formatOvers`, `calculateRunRate`, `calculateRequiredRunRate`, `calculateStrikeRate`, `calculateEconomy`, `getRunsBucket`, `calculatePredictionPoints`.

## 2. State Transition Flow

```mermaid
stateDiagram-v2
    [*] --> InProgress_Inn1
    InProgress_Inn1 --> InProgress_Inn1: applyDelivery()
    InProgress_Inn1 --> InProgress_Inn2: All out OR overs completed (TARGET_SET)
    InProgress_Inn2 --> InProgress_Inn2: applyDelivery()
    InProgress_Inn2 --> Completed: Target chased OR all out OR overs completed
    Completed --> [*]
```

## 3. Core Formulas (Integer Overs Only)

- **Overs:** `${Math.floor(legalBalls / ballsPerOver)}.${legalBalls % ballsPerOver}` (`17` → `"2.5"`, `18` → `"3.0"`).
- **Run Rate:** `(totalRuns * ballsPerOver) / legalBalls` (`0` when `legalBalls === 0`).
- **Required Run Rate:** `((targetRuns - currentRuns) * ballsPerOver) / remainingLegalBalls` (`0` if target reached or no balls left).
- **Batter Strike Rate:** `(runs * 100) / ballsFaced` (`0` when `ballsFaced === 0`; wides excluded from `ballsFaced`, no-balls included).
- **Bowler Economy:** `(runsConceded * ballsPerOver) / legalBalls` (`byes` & `leg_byes` excluded from `runsConceded`).
- **Prediction Buckets:** `0–5` → `"0-5"`, `6–10` → `"6-10"`, `11+` → `"11+"`. Scoring: exact `10`, adjacent `3`, else `0`.

## 4. Key Cricket Rules & Simplifications

**Supported:** dots, 1/2/3/4/6, wides, multiple/consecutive wides, no-balls (+ bat runs/extras), byes, leg-byes, bowled/caught/lbw/run-out/stumped/hit-wicket, stumping on wide, run-out not credited to bowler, free hit awarded on no-ball / carried through wide & no-ball / consumed on legal delivery, maidens, consecutive & max bowler overs, 10 wickets all-out, chase/defence/tie margins, replay & gap/duplicate detection.

**Deliberate Simplifications (Documented):**
- Rare dismissals (`obstructing the field`, `timed out`, `handled the ball`, `hit ball twice`) are out of scope for the live simulator.
- Super overs on tied matches are not auto-triggered (match finishes cleanly as `result.type = 'tie'`).
- Overthrows are modeled via explicit `batterRuns` / `completedRuns`.
- Database prediction settlement and WebSocket frame formatting live outside the pure engine.

## 5. Complexity

- `applyDelivery`: **O(1)** time per delivery (copies active batter/bowler maps bounded by 11 players).
- `replayDeliveries`: **O(N)** time for `N` deliveries (~10,000 deliveries in ~46–77 ms in Vitest on Node 22).
