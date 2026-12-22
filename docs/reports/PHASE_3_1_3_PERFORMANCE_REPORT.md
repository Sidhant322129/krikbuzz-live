# Phase 3.1.3 Performance Hardening & Index Audit Report

**Date (IST):** 2026-12-22
**Status:** Correctness & regression gates **100% PASSED**. Real local-to-Supabase timing measured honestly below (pending re-measurement inside same-region Render deployment).

---

## 1. Real 30-Delivery Monotonic Clock Benchmark (`performance.now()`)

Environment: Local Windows dev machine → remote Supabase Mumbai (`db.rnratxstbyqnyraygjdn.supabase.co:5432`, strict TLS `rejectUnauthorized: true`), `SIMULATOR_INTERVAL_MS=2500`, zero calls to `/simulate`.

| Metric | Measured Value |
| --- | --- |
| Total committed deliveries | **`30`** (`seq 8..37`) |
| Consecutive intervals measured | **`29`** |
| Min interval | `951.9 ms` |
| Avg interval | **`4013.3 ms`** |
| P50 interval | `4040.2 ms` |
| P95 interval | `5570.6 ms` |
| Max interval | `12124.7 ms` |
| Intervals > 3000ms | **`17 / 29`** |
| Avg DB transaction latency | `1373.5 ms` (dropped from `2642.7 ms` cold → **`394.1 ms`** warm) |
| P95 DB transaction latency | `3988.0 ms` |
| Max DB transaction latency | `8088.5 ms` |
| Duplicate sequences | **`0`** |
| Missing sequences | **`0`** |

### Honest Assessment
- **Correctness target:** **PASSED** (`0` duplicates, `0` gaps, strictly increasing integer `seq`).
- **Local `<3000ms` timing target:** **NOT MET on local home Wi-Fi → remote Supabase** because network RTT (`394–8088 ms`) adds directly onto PostgreSQL's `NOW()` clock evaluated at transaction update. Re-measure once deployed in the same region on Render where RTT is typically `<10 ms`.

## 2. Optimizations Applied
- Cached immutable team rosters (`rosterCache`), active cycle numbers (`cycleCache`), and innings IDs (`inningsCache`) inside [demo-simulator-runner.ts](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/services/demo-simulator-runner.ts), eliminating 2–3 redundant remote Supabase round-trips per steady-state tick.

## 3. Duplicate Index Audit (`pg_indexes` + `pg_constraint`)
Confirmed **two exact duplicate B-tree indexes** on `public.balls`:
- `idx_balls_match_seq` duplicates **`balls_match_id_seq_key`** (`UNIQUE (match_id, seq)`)
- `idx_balls_innings_order` duplicates **`balls_innings_id_over_number_delivery_index_key`** (`UNIQUE (innings_id, over_number, delivery_index)`)

Proposed (unapplied!) cleanup migration: [003_drop_duplicate_ball_indexes.sql.proposed](file:///c:/Users/sidha/OneDrive/Desktop/krikbuzz-live/backend/src/db/migrations/003_drop_duplicate_ball_indexes.sql.proposed) (~33% reduction in `balls` index storage & write overhead).
