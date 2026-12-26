# Operations Runbook — Krikbuzz Live (Through 31 January 2027)

## 1. Ownership & Service Targets
- **Service Owner:** Repository maintainer (`Sidhant322129/krikbuzz-live`)
- **Operational Window:** Live & continuously simulating through **31 January 2027**
- **Health Endpoint:** `GET /api/health` → `200 {"status":"ok"}`
- **Readiness Endpoint:** `GET /api/health/ready` → `200 {"status":"ready"}` (verifies PostgreSQL connectivity)
- **Operational Freshness Endpoint:** `GET /api/health/status` → public-safe DB/Redis/simulator freshness (`lastCommittedSeq`, `lastBallAgeMs`, `gapsOverThreshold`, `stalled`) & AI router counts (zero secrets)
- **Expected Simulator Cadence:** `SIMULATOR_INTERVAL_MS=2500` (1 delivery ≤ 3s under normal load)

## 2. Always-Live Hosting & Sleep Incident (`seq 9019 → 9020`)
- Read-only inspection on `2026-12-26` confirmed contiguous `seq 9019` (`2026-12-25T17:16:39.473Z`) → `9020` (`2026-12-26T09:50:45.052Z`) in the **same `cycleId` and `innings: 1`** — a **`59,646s` (`16h 34m 06s`)** gap caused by **Render free-instance sleep**, followed immediately by normal `~2.5s` cadence (`9021..9023`).
- **Required owner remediation:** Move to a non-sleeping Render Web Service plan (or compatible always-on host) through **31 January 2027**. Do **not** use fake keep-alive traffic to mask sleeping instances.
- **20-minute idle verification (after upgrading hosting):** Record `lastSeq` and timestamp, close all clients, wait 20 minutes with zero intentional traffic, then inspect `GET /api/matches/demo/balls?since=<startSeq>`. Expect `~480` contiguous balls with max gap `<= 3s` (including across cycles).

## 3. Monitoring Setup
- **Uptime Ping:** Configure an external HTTP monitor (e.g. UptimeRobot / BetterStack) polling `GET /api/health` every 5 minutes, with alert email on 2 consecutive non-200 responses.
- **Readiness Check:** Daily check of `GET /api/health/ready` and `GET /api/matches/demo/scorecard` to verify `lastSeq` is advancing.
- **Log Signals to Watch:**
  - `ECONNRESET` / `pg` socket errors (handled safely inside `withTransaction` as of `5c1f8b3`; watch for spikes indicating Supabase pooler resets).
  - `ai_provider_unavailable` / Gemini `503` warnings (expected under free-tier load; degrades cleanly to deterministic fallback without blocking the simulator or WebSocket stream).
  - `redis_bridge` disconnect/reconnect logs (if `REDIS_URL` is configured).
- **Storage & Memory:** Periodically inspect `pg_total_relation_size('balls')` and Node RSS memory on Render. Demo cycles auto-rollover safely without growing unbounded in-memory replay buffers.

## 3. Incident Recovery Playbook
1. **Service unreachable / `502` on Render:**
   - Check Render service status & recent deploy logs.
   - Roll back to the last known green commit in Render dashboard if triggered by a deploy.
2. **Database readiness failure (`GET /api/health/ready` returns `503`):**
   - Confirm Supabase project is active (not paused) and Shared Session Pooler (`:5432`) is reachable.
   - Verify `SUPABASE_CA_CERT_PATH` points to the mounted Root CA file (never disable `rejectUnauthorized: true`).
   - Restart the Render web service once DB connectivity returns.
3. **Simulator stalled (`lastSeq` stops advancing):**
   - Confirm `SIMULATOR_ENABLED=true` and check logs for lock or transaction errors.
   - Restart the service; `demo-simulator-runner.ts` automatically recovers committed state from PostgreSQL and continues contiguous `seq` numbering.
4. **Gemini quota exhausted / outage:**
   - No immediate outage for core cricket scoring, predictions, or WebSockets.
   - Commentary and Ask degrade cleanly with honest fallback labels; moderation fails closed (`503`) to prevent unmoderated chat publishing.
5. **Redis outage (when `REDIS_URL` is set):**
   - Single-instance broadcasts continue directly in-process; Redis bridge retries with backoff.

## 4. Public Post-Deploy Verification Command
```powershell
powershell -NoProfile -File .\scripts\post-deploy-verify.ps1 `
  -BaseUrl "https://krikbuzz-live-nip0.onrender.com" `
  -AllowedHosts "krikbuzz-live-nip0.onrender.com" `
  -RunBenchmark
```
For the standalone 12-second public reconnect recovery test:
```powershell
$env:WS_URL = "wss://krikbuzz-live-nip0.onrender.com/ws?matchId=demo"
$env:HTTP_ORIGIN = "https://krikbuzz-live-nip0.onrender.com"
node scripts/benchmark-ws-remote.mjs --reconnect-check
```
