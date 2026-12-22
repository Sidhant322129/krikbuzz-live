# Deployment Guide — Single-Origin Render Web Service

## 1. Architecture
In production, one Node.js web service serves:
- Compiled React SPA (`frontend/dist`)
- Express REST API (`/api/*`)
- Native WebSocket server (`/ws?matchId=<id>&since=<seq>`)

## 2. Build & Start Commands (Render)
- **Build command:** `npm ci && npm run build`
- **Start command:** `npm run start`
- **Health check path:** `/api/health` (returns HTTP `200 { "status": "ok" }`)

## 3. Required Environment Variables (Set in Render Dashboard — Never Commit)

| Variable | Example / Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | Provided automatically by Render |
| `HOST` | `0.0.0.0` |
| `LOG_LEVEL` | `info` |
| `DATABASE_URL` | Supabase PostgreSQL Shared Session Pooler URL (`:5432`) |
| `SUPABASE_CA_CERT_PATH` | Path to mounted Supabase Root CA cert (strict TLS `rejectUnauthorized: true`) |
| `JWT_SECRET` | Random secret ≥ 32 chars |
| `SIMULATOR_ENABLED` | `true` |
| `SIMULATOR_INTERVAL_MS` | `2500` |
| `DEMO_MATCH_ID` | `demo` |
| `GEMINI_API_KEY` | Google Gemini API key (backend-only secret) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `AI_ENABLED` | `true` (or `false` to operate in fallback-only mode) |
| `AI_REQUEST_TIMEOUT_MS` | `5000` |
| `AI_MAX_RETRIES` | `2` |
| `AI_MODERATION_RPM` / `AI_MODERATION_RPD` | Optional workload overrides (default `7` / `220`) |
| `AI_ASK_RPM` / `AI_ASK_RPD` | Optional workload overrides (default `5` / `160`) |
| `AI_COMMENTARY_RPM` / `AI_COMMENTARY_RPD` | Optional workload overrides (default `3` / `120`) |

## 4. Post-Deploy Verification Checklist
1. `GET https://<domain>/api/health` → `200 { "status": "ok" }`
2. `GET https://<domain>/api/health/ready` → `200 { "status": "ready" }`
3. `GET https://<domain>/api/matches/demo/scorecard` → `200` with integer `lastSeq`
4. Open `https://<domain>` on desktop & mobile — verify live score updates via `wss://`
5. Run 50-client remote benchmark against `wss://<domain>/ws?matchId=demo&since=<seq>`
