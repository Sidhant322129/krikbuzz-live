# Krikbuzz Live — Technical Walkthrough Cheat-Sheet

Use this concise reference during the 50% technical code walkthrough evaluation.

## 1. Architecture in 30 Seconds
- **Monorepo:** npm workspaces (`shared`, `backend`, `frontend`) with strict TypeScript and a single root `package-lock.json`.
- **Single Public Origin:** Express serves compiled React SPA, `/api/*` REST routes, and native `/ws` WebSocket upgrades on one HTTP server/port.
- **PostgreSQL = durable source of truth** (strict TLS CA verification in prod; `SELECT ... FOR UPDATE` row locking prevents double-sequence / double-prediction races).
- **Redis = optional horizontal fan-out (`G1`)** with origin echo filtering and graceful single-instance degradation when `REDIS_URL` is unset.

## 2. High-Signal Interview Q&A

### Q: How do you guarantee cricket scoring correctness and testability?
- The entire scoring engine in `shared/src/cricket/` is **pure and deterministic**: no DB, Redis, Express, WebSocket, `Date.now()`, or randomness inside `applyDelivery()`.
- Handles MCC edge cases: combined `no_ball + bye/leg_bye` (byes not charged to bowler), run-outs not credited to bowler, free hits, strike rotation, and `OVER_STARTED` emitted once even on a wide/no-ball first delivery.

### Q: How do you guarantee zero missing, duplicate, or out-of-order deliveries on reconnect?
- Every ball gets a monotonically increasing integer `seq` allocated atomically inside PostgreSQL.
- `useMatchStream.ts` tracks the **last contiguous `seq`**, buffers any forward-gap live frames, calls `GET /api/matches/:id/balls?since=<cursor>`, never skips ahead past a missing sequence, and uses a `replaySettleTimer` so recovery returns cleanly to `LIVE`.
- `LiveMatchPreview.tsx` keeps `initialStreamSince` fixed after initial snapshot load so scorecard reconciliations never re-mount the WebSocket.

### Q: How does "What Did I Miss?" (`D3`) avoid shifting totals while live balls continue?
- `useMatchStream.ts` captures `fromSeq` before an outage and freezes `toSeq` on contiguous recovery into a deduped `reconnectEpisode`.
- `GET /api/matches/:id/catch-up?since=<from>&through=<to>` aggregates deterministically across `(fromSeq, throughSeq]`, splits segments by `(cycleId, inningsNumber)`, and attaches only the caller's own verified prediction settlements when a valid Bearer token is present.

### Q: How do you prevent AI hallucinations and quota starvation?
- **Arithmetic stays in trusted SQL/TS code** — the LLM never computes scores, run rates, or rankings.
- **G2 Innings Highlights:** server builds an allowlist of verified facts with `evidenceRef` IDs; the LLM only selects 3 distinct IDs validated by strict Zod schema.
- **Commentary:** `validateCommentaryText()` rejects invented speeds/weather/crowd, contradicted boundaries/wickets, and misattributed run-outs. `generateForBatch()` covers an entire batch in 1 API call and isolates per-ball fallback failures.
- **Independent budgets (`ai.quota.ts`):** `moderation`, `ask`, `commentary`, and `summary` each have separate RPM/RPD caps so commentary can never starve moderation or Q&A.
- **Honest free-tier math:** At `2500 ms`/ball (`34,560` balls/day), `120 RPD` yields `~0.35%` unbatched, `~2.08%` at 6-ball batching (`720`/day), and `~4.17%` at 12-ball batching. Non-AI items are always explicitly labeled `fallback`.

### Q: How do you prevent double predictions and early distribution leaks?
- `UNIQUE (user_id, match_cycle_id, innings_number, over_number)` + `FOR UPDATE` row lock enforce one prediction per fan per over even under concurrent races.
- Predictions lock on the first delivery (including wides/no-balls), and community bucket percentages are withheld by the server until lock.
- Demo cycle rollovers use `SELECT COALESCE(MAX(cycle_number), 0) + 1` and isolate leaderboard rank deltas by `cycleNumber`.

### Q: Why cache the full scorecard by `{ cycleId, lastSeq }`?
- Gives O(1) warm reads (`0 ms` measured on `krikbuzz_test`) with zero staleness: any new committed ball (`lastSeq++`) or rollover (`cycleId` change) invalidates automatically and recomputes strictly from `WHERE match_cycle_id = $1`.

### Q: What security guardrails are enforced?
- Parameterized SQL everywhere (`$1, $2, ...`), strict Zod validation, `bcryptjs` password hashing, `HS256` JWT, Helmet CSP in prod, `trust proxy = 1` behind Render, strict TLS CA verification (`rejectUnauthorized: true`), same-origin WebSocket `Origin` enforcement (blocking foreign browser origins with `403` while allowing CLI clients omitting `Origin`), redacting logger (`api_key`, `vapid_private_key`, `redis_url`, push secrets), and zero secrets in `VITE_*` or Git history.

### Q: What breaks first at 100,000 concurrent fans, and how would you scale it? *(Hypotheses)*
1. **First bottleneck — Single Node.js event loop / socket fan-out & TLS termination:** 100k concurrent WebSockets exceed a single container's RAM (~1–2 GB just for buffers/descriptors) and outbound serialization/write loop CPU.
   - **Mitigation:** Horizontally scale stateless WS gateway pods behind an L7 load balancer using Redis Pub/Sub (or NATS/Kafka) already abstracted in `redis-bridge.ts`, keeping **one** authoritative simulator leader via `simulator-lease.ts` + DB row lock.
2. **Second bottleneck — PostgreSQL connection saturation & replay storms after a restart:** A brief blip causing 100k simultaneous reconnects hitting `GET /balls?since=...` and `scorecard` will exhaust the Supabase pooler (`PG_POOL_MAX=5`).
   - **Mitigation:** Put jittered exponential backoff on clients (already in `useMatchStream.ts`), cache immutable recent ball pages (`seq` range) and `{ cycleId, lastSeq }` scorecards in Redis/CDN with short TTL, separate read replicas for replay/Ask/scorecard queries, and use PgBouncer transaction pooling.
3. **Third bottleneck — Unbounded `balls` growth & AI quota exhaustion:** At `2.5s`/ball (`34,560`/day), months of history grow indexes while LLM free-tier caps (`120 RPD`) cover only `~2.08%` of batched deliveries.
   - **Mitigation:** Partition `balls` by `match_cycle_id`/month, serve cold historical moments from object storage/archival tables, use dedicated paid/secondary commentary provider routing (`ai.router.ts`) with strict priority reservation for moderation and Ask, and decouple commentary workers horizontally via queue partitions (`SKIP LOCKED`).
