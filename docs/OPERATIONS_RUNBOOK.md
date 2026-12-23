# Operations Runbook — Krikbuzz Live (Through 31 January 2027)

## 1. Ownership & Service Targets
- **Service Owner:** Repository maintainer (`Sidhant322129/krikbuzz-live`)
- **Operational Window:** Live & continuously simulating through **31 January 2027**
- **Health Endpoint:** `GET /api/health` → `200 {"status":"ok"}`
- **Readiness Endpoint:** `GET /api/health/ready` → `200 {"status":"ready"}` (verifies PostgreSQL connectivity)
- **Expected Simulator Cadence:** `SIMULATOR_INTERVAL_MS=2500` (1 delivery ≤ 3s under normal load)

## 2. Monitoring Setup (Recommended Free-Tier)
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
$env:SMOKE_BASE_URL = "https://<your-service>.onrender.com"
$env:SMOKE_ALLOWED_HOSTS = "<your-service>.onrender.com"
node scripts/smoke-public.mjs
```
To run the 50-client `wss://` benchmark after warm-up:
```powershell
$env:WS_URL = "wss://<your-service>.onrender.com/ws?matchId=demo&since=<current-lastSeq>"
$env:WS_CLIENTS = "50"
$env:WS_DELIVERIES = "30"
node scripts/benchmark-ws-remote.mjs
```
