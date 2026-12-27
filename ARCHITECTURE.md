# Architecture — Krikbuzz Live

## 1. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients["Clients (Mobile-First Browsers)"]
        UI["React + Vite + TypeScript UI<br/>(Scoreboard, Predictions, Chat, Ask AI)"]
    end

    subgraph Origin["Single Public Origin (Render Web Service)"]
        API["Express REST API (/api/*)<br/>JWT Auth, Zod Validation, Helmet"]
        WS["Native WebSocket Server (/ws)<br/>Match Rooms, Replay-to-Live, Heartbeats"]
        STATIC["Static Asset Server<br/>(Compiled React Frontend)"]
        SIM["Live Cricket Simulator<br/>(2.5s tick, 'demo' continuous loop)"]
        CORE["Pure Cricket Scoring Engine<br/>(shared/ — Zero I/O dependencies)"]
        AI["Gemini AI Service<br/>(Async Commentary, Moderation, Grounded Ask)"]
    end

    subgraph Data["Data & Messaging Layer"]
        PG[("Supabase PostgreSQL (Mumbai)<br/>Durable Source of Truth<br/>TLS Verified, Pooler :5432")]
        REDIS[("Redis<br/>Pub/Sub Fan-out, Leader Lock,<br/>Rate Limits & Hot Cache")]
    end

    subgraph External["External AI Provider"]
        GEMINI["Google Gemini API<br/>(gemini-3.5-flash-lite)"]
    end

    UI -->|"HTTPS REST + Bearer JWT"| API
    UI <-->|"WSS /ws?matchId=...&since=..."| WS
    UI -->|"GET /*"| STATIC

    API --> PG
    API --> REDIS
    API --> AI
    SIM --> CORE
    SIM --> PG
    SIM --> REDIS
    SIM -->|"Async (non-blocking)"| AI
    REDIS -->|"Pub/Sub"| WS
    WS -->|"Replay missed seq"| PG
    AI -->|"Structured JSON Output"| GEMINI
```

## 2. Repository Layout

```text
krikbuzz-live/
├── shared/src/              # Pure cricket engine, Zod schemas, shared types
├── backend/src/
│   ├── routes/  controllers/  middleware/
│   ├── services/            # Auth, simulator, push
│   │   └── ai/              # Commentary worker, Ask, moderation, summaries, quotas
│   ├── repositories/        # Parameterized SQL
│   ├── realtime/            # WebSocket server, replay, fan-out, Redis bridge
│   └── db/                  # Pool, migrations, seed
├── frontend/src/            # components/ pages/ hooks/ context/ lib/
├── scripts/                 # Smoke tests, benchmarks, preflights
├── docs/
└── .github/workflows/       # CI
```

## 3. Core Design Principles

1. **Single durable source of truth:** PostgreSQL stores users, matches, match cycles, sequenced balls (`UNIQUE(match_id, seq)`), predictions (`UNIQUE(user_id, match_cycle_id, innings, over_number)`), points, and chat messages.
2. **Pure domain core:** Cricket rules (runs, extras, legal ball counting, overs, run rate, innings/match completion) live in `shared/src/cricket/` with zero I/O dependencies.
3. **Never block the live feed on AI:** Every ball is committed to PostgreSQL and broadcast immediately over WebSocket/Redis. Gemini commentary runs asynchronously and updates the delivery afterward (or falls back cleanly with an explicit `commentarySource` marker).
4. **Replay-to-live correctness:** On `/ws?matchId=<id>&since=<seq>`, the server subscribes the socket to live events first (buffering them), queries PostgreSQL for `seq > since`, streams historical deliveries, then flushes buffered live events strictly deduplicated and sorted by `seq`.
5. **Single-origin deployment:** In production on Render, the backend serves `/api/*`, `/ws`, and the compiled React SPA from one public origin, avoiding CORS complexity.
6. **Zero secret leakage:** Strict `.gitignore`, strict TLS CA verification (`rejectUnauthorized: true`), parameterized SQL, and no backend secrets in `VITE_*` variables.

## 4. Database ER Diagram (Phase 2.1 Schema)

```mermaid
erDiagram
    users ||--o{ predictions : places
    users ||--o{ chat_messages : posts
    users ||--o{ push_subscriptions : owns

    teams ||--o{ players : rosters
    teams ||--o{ matches : plays

    matches ||--o{ match_cycles : loops_as
    matches ||--o{ balls : sequences
    matches ||--o{ chat_messages : hosts
    matches ||--o{ predictions : scopes

    match_cycles ||--o{ innings : contains
    match_cycles ||--o{ balls : groups
    match_cycles ||--o{ predictions : isolates

    innings ||--o{ balls : records
    innings ||--o| innings_summaries : summarizes

    balls ||--o| ball_commentary : annotates
```

## 5. Key Database Patterns

- **Reconnect replay query:**
  ```sql
  SELECT * FROM balls
  WHERE match_id = $1 AND seq > $2
  ORDER BY seq ASC;
  ```
- **Sequence allocation:** `matches.last_seq` advances monotonically inside the same transaction that inserts into `balls` (`UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq`). Because `UNIQUE (match_id, seq)` is enforced, concurrent writers cannot create duplicate sequence numbers, and looping the `'demo'` match creates a new `match_cycles` row without ever resetting `last_seq`.
- **RLS note:** All 13 tables have `ENABLE ROW LEVEL SECURITY` and revoke `PUBLIC`/`anon`/`authenticated` access. The backend's privileged connection role bypasses RLS, so JWT RBAC + parameterized queries enforce authorization at the API layer.

## 6. Match Time Machine, Commentary Worker & Multi-Instance Extensions

- **Match Time Machine (`GET /api/matches/:id/snapshot?seq=N` + `POST /api/matches/:id/ask` with optional `asOfSeq`):** Resolves `match_cycle_id` and `innings_number` server-side from the committed ball at `seq`, replays only that cycle's deliveries `<= seq` through the pure deterministic scorecard engine, computes factual turning points (`computeTurningPoints`), and caches pinned Ask responses separately from live state so future deliveries never mutate historical answers.
- **Single Bounded Commentary Worker (`backend/src/services/ai/commentary-worker.ts`):** Replaces competing live/startup generation calls with one async worker claiming durable `ball_commentary` rows via `FOR UPDATE SKIP LOCKED` and expiring `claimed:<leaseToken>` ownership. Polling always invokes `drainOnce(false)` so live deliveries wait for `AI_COMMENTARY_BATCH_SIZE` (`6`) or `AI_COMMENTARY_BATCH_WAIT_MS` (`16000ms` to match `6 × 2500ms`), reserving immediate backlog chaining strictly for full-batch recovery. Partitions batches strictly by `(match_id, match_cycle_id)`, enforces strict factual validation (rejecting invented players, milestones, dismissal claims, numeric boundary contradictions, and unsupported shot directions), validates 1-to-1 `seq` mapping, and enforces both per-workload and provider-wide (`AI_PROVIDER_RPM`/`RPD`) budgets.
- **Snapshot-Consistent Scorecard & Ask Reads (`scorecard.repository.ts`, `ask.service.ts`):** `GET /api/matches/:id/scorecard` and live `POST /api/matches/:id/ask` execute their snapshot queries on one `pg.Client` inside `BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ`, eliminating torn reads under concurrent deliveries.
- **Operational Freshness & Reliability (`simulator.service.ts`, `health.routes.ts`, `websocket-server.ts`):** Preserves exact `GET /api/health` (`{"status":"ok"}`) and `GET /api/health/ready` (`{"status":"ready"}`), adding bounded public-safe `GET /api/health/status` (DB readiness, Redis connectivity, simulator `lastCommittedSeq`, `lastBallAgeMs`, `gapsOverThreshold`, `stalled` watchdog, and AI router telemetry with zero secrets). `pool.ts` enables TCP `keepAlive`, `demo-simulator-runner.ts` bounds cycle/innings caches (`64` entries), and `websocket-server.ts` allows same-origin browser upgrades and CLI clients omitting `Origin` while blocking unrelated foreign browser origins (`403`).
- **Optional Commentary-Only 3-Provider Failover Router (`ai.router.ts`, `openai-compatible.client.ts`, `cloudflare.client.ts`, `cloudflare.budget.ts`):** Keeps Gemini as primary for all AI workloads (`moderation`, `ask`, `summary`, `commentary`) and routes **allowlisted ball-fact commentary ONLY** (never chat messages, user IDs, or Ask questions) through **`Gemini → Groq/OpenAI-compatible → Cloudflare Workers AI → deterministic fallback`** when `AI_ROUTING_MODE=failover`. Each provider has independent RPM/RPD quotas, circuit breakers, HTTPS/no-redirect enforcement, and redaction. Cloudflare additionally tracks UTC-day neuron usage via atomic Redis Lua reservation+settlement (`CLOUDFLARE_MAX_NEURONS_PER_DAY` hard-capped at `10,000`, default safety ceiling `8,500`) and uses `CLOUDFLARE_AI_TIMEOUT_MS` (`10000ms` default) so ~5.8s edge-model batch latency does not trigger premature timeouts.
- **Redis Multi-Instance Support (`G1` + Distributed AI Quota + Reconnect Recovery):** Optional `REDIS_KEY_PREFIX`-scoped Redis Pub/Sub bridge (`redis-bridge.ts`), atomic Lua sliding-window `5/10s` chat rate limiter (`chat-rate-limit.ts`), owner-bound simulator leader lease (`simulator-lease.ts`), and atomic Lua distributed AI quota coordinator (`ai.quota.redis.ts`, all restoring `connected` on `'ready'` after transient blips), with PostgreSQL `SELECT ... FOR UPDATE` + `NOW() >= next_delivery_at` retained as the authoritative single-writer guard.

## 7. How the Three Key Behaviours Work

**Reconnecting fan.** The client remembers the last `seq` and reconnects with `/ws?matchId=demo&since=<seq>` using exponential backoff with jitter. The server registers the socket first, so new balls are buffered. It then reads the latest committed `seq`, sends missed balls from PostgreSQL in pages of 200, drops buffered duplicates, sends the rest in order and marks the socket live. A client more than 1 MiB behind is closed with code `1013` and resumes the same way.

**No invented numbers.** Ask the Match computes every figure in code from the stored balls. Common questions are matched by rules. For other phrasings the LLM only picks an intent from a fixed schema; it never writes a number. Questions the data cannot answer are refused. Commentary receives ball facts only, is validated against them, and falls back to a labelled template line.

**Feed never waits for AI.** A ball is committed and broadcast first. A separate worker adds commentary later.

## 8. Trade-offs

| Decision | Why | Cost |
| --- | --- | --- |
| Native `ws`, not Socket.IO | Small protocol, explicit replay by `seq` | Reconnect and heartbeat logic is our own |
| PostgreSQL as the only source of truth | Replay and scoring stay correct after a restart | Every replay reads the database |
| Single origin on one Render service | No CORS, one deployment | API, sockets and simulator share one process |
| Redis optional | Runs free on one instance | Multi-instance fan-out needs it |
| Chat moderation fails closed | Unchecked abuse is never published | Chat returns `503` when the AI quota or provider is down |
| Batched commentary (6 balls) | Fits free-tier quotas | Commentary trails the live ball |

## 9. What Breaks First at 100,000 Fans

The load test so far is 50 clients, so this is a design estimate, not a measurement.

1. **Reconnect storms.** A restart makes every fan replay at once against a database pool of 5 connections. Fix: serve recent balls from a Redis or in-memory ring buffer and widen the client's reconnect jitter.
2. **Fan-out on one process.** Each ball means one send per socket. Fix: many stateless WebSocket instances subscribed to Redis Pub/Sub behind a load balancer.
3. **Database writes from predictions and chat.** Fix: queue writes, settle predictions in a background worker, cache the leaderboard.
4. **AI quotas.** Commentary is generated once per ball, so it does not grow with fans; moderation and Ask do. Fix: paid quota, caching and stricter per-user limits.
