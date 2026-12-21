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

## 2. Proposed Monorepo Folder Structure

```text
krikbuzz-live/
├── AGENTS.md                        # Engineering rules & workflow contract
├── ARCHITECTURE.md                  # This document
├── LICENSE                          # Existing license (preserved)
├── README.md                        # Project overview & quickstart
├── .gitignore                       # Blocks secrets, certs, build/test artifacts
├── .gitattributes                   # Consistent LF/CRLF normalization
├── docs/
│   ├── REQUIREMENTS.md              # M1–M7, G1–G2, Bonus, Differentiating & RTM
│   ├── ROADMAP.md                   # Phased delivery plan
│   ├── AI_USAGE_LOG.md              # Honest log of AI-assisted work
│   └── TEST_PLAN.md                 # Testing strategy & critical edge cases
├── shared/                          # Pure shared package (zero Node/browser I/O)
│   └── src/
│       ├── cricket/                 # Pure scoring engine & ball state machine
│       ├── schemas/                 # Shared Zod validation schemas
│       └── types/                   # Shared API & WebSocket event types
├── backend/                         # Express + ws + pg + redis + Gemini server
│   ├── .env.example                 # Safe placeholder environment variables
│   └── src/
│       ├── config/                  # Typed env parsing & TLS CA loading
│       ├── infra/                   # pg pool, redis clients, logger
│       ├── middleware/              # auth, requireRole, rateLimit, errorHandler
│       ├── modules/
│       │   ├── auth/                # signup, login, JWT, bcryptjs
│       │   ├── matches/             # match queries & ball replay endpoints
│       │   ├── engine/              # simulator loop & G1 Redis leader lock
│       │   ├── predictions/         # locked predictions, scoring, leaderboard
│       │   ├── chat/                # persistent chat, 5/10s limit, moderation
│       │   ├── ai/                  # Gemini commentary, batching, fallback
│       │   └── ask/                 # grounded Ask the Match Q&A
│       ├── ws/                      # /ws upgrade, match rooms, replay buffer
│       ├── db/migrations/           # Ordered SQL migrations
│       └── server.ts                # HTTP + WS bootstrap & static SPA serving
├── frontend/                        # React + Vite + Tailwind + TS client
│   ├── .env.example                 # Public VITE_* placeholders only
│   └── src/
│       ├── app/                     # Router, providers (Query, Theme, Auth)
│       ├── components/              # Accessible UI primitives & layout shell
│       ├── features/
│       │   ├── auth/                # Signup/login flows
│       │   ├── match/               # Scoreboard, live feed, connection badge
│       │   ├── predictions/         # Over prediction card & leaderboard
│       │   ├── chat/                # Realtime fan chat
│       │   └── ask/                 # Grounded Ask the Match panel
│       └── lib/                     # API client, resilient wsClient
├── tests/                           # Cross-service integration, WS, 50-client, E2E
└── .github/
    └── workflows/                   # CI: typecheck, lint, test, build
```

## 3. Core Design Principles

1. **Single durable source of truth:** PostgreSQL stores users, matches, match cycles, sequenced balls (`UNIQUE(match_id, seq)`), predictions (`UNIQUE(user_id, match_cycle_id, innings, over_number)`), points, and chat messages.
2. **Pure domain core:** Cricket rules (runs, extras, legal ball counting, overs, run rate, innings/match completion) live in `shared/src/cricket/` with zero I/O dependencies.
3. **Never block the live feed on AI:** Every ball is committed to PostgreSQL and broadcast immediately over WebSocket/Redis. Gemini commentary runs asynchronously and updates the delivery afterward (or falls back cleanly with an explicit `commentarySource` marker).
4. **Replay-to-live correctness:** On `/ws?matchId=<id>&since=<seq>`, the server subscribes the socket to live events first (buffering them), queries PostgreSQL for `seq > since`, streams historical deliveries, then flushes buffered live events strictly deduplicated and sorted by `seq`.
5. **Single-origin deployment:** In production on Render, the backend serves `/api/*`, `/ws`, and the compiled React SPA from one public origin, avoiding CORS complexity.
6. **Zero secret leakage:** Strict `.gitignore`, strict TLS CA verification (`rejectUnauthorized: true`), parameterized SQL, and no backend secrets in `VITE_*` variables.
