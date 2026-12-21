# AGENTS.md — Krikbuzz Live Project Instructions

This file defines the canonical engineering rules, architecture boundaries, API contract, security rules, and phase-by-phase workflow for **Krikbuzz Live**.

## 1. Project Overview

- **Product:** Krikbuzz Live — mobile-first, AI-powered real-time cricket match centre
- **Submission type:** Solo Full Stack Developer hiring challenge
- **Deadline:** 27 December 2026, 11:59 PM IST (internal deadline: 27 December 2026, 6:00 PM IST)
- **Operational requirement:** Must remain live and operational through 31 January 2027
- **Evaluation:** 50% working project, 50% technical AI code walkthrough
- **Guiding principle:** The author must understand every line of code. Prefer clarity, correctness, and maintainability over cleverness or over-engineering.

## 2. Technology Stack

- **Frontend:** React, TypeScript (strict), Vite, Tailwind CSS, React Router, TanStack Query, Zustand (only where needed), Lucide React, Recharts (only where needed)
- **Backend:** Node.js, Express, TypeScript (strict), native WebSocket (`ws`), PostgreSQL (`pg`), Redis (`redis`), Zod, JWT (`jsonwebtoken`), `bcryptjs`, `helmet`, structured logging
- **AI:** Official Google Gemini SDK (`@google/genai`), structured outputs, preferred model `gemini-3.5-flash-lite`, asynchronous commentary generation, AI moderation, grounded Q&A
- **Testing & CI:** Vitest, Supertest, Playwright, WebSocket integration tests, 50-client concurrency tests, GitHub Actions
- **Deployment target:** Single public origin on Render (backend serves compiled React app, `/api` REST routes, and `/ws` WebSocket)

## 3. Repository Structure

```text
krikbuzz-live/
├── AGENTS.md
├── ARCHITECTURE.md
├── LICENSE                  # Preserve untouched
├── README.md                # Preserve original summary
├── .gitignore
├── .gitattributes
├── docs/
│   ├── REQUIREMENTS.md      # M1-M7, G1-G2, Bonus, Differentiating + Traceability Matrix
│   ├── ROADMAP.md           # Phase-by-phase delivery plan
│   ├── AI_USAGE_LOG.md      # Honest record of AI-assisted work
│   └── TEST_PLAN.md         # Testing strategy, gates & verification matrix
├── shared/                  # Shared types, Zod schemas, pure domain constants (no Node/browser deps)
├── backend/                 # Express + ws + pg + redis + Gemini backend
│   └── .env.example
├── frontend/                # React + Vite + Tailwind frontend
│   └── .env.example
├── tests/                   # Cross-service integration, WS, concurrency, and E2E tests
└── .github/
    └── workflows/           # CI pipelines
```

## 4. Architecture & Domain Boundaries

- **PostgreSQL** is the durable source of truth (Supabase PostgreSQL, Mumbai, Shared Session Pooler, port 5432, strict TLS CA verification).
- **Redis** (`redis://127.0.0.1:6379` locally via Docker `krikbuzz-redis`) provides transient pub/sub synchronization, leader locking, rate-limit counters, and short-lived caches.
- **Cricket scoring engine** MUST remain pure and independent of Express, WebSockets, Redis, PostgreSQL, and Gemini SDK so it is deterministic and trivially unit-testable.
- **No unnecessary microservices.** Keep a clean modular monorepo deployable as a single web service.

## 5. Exact Required API Contract

Never rename, remove, or break these endpoints or shapes:

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` — Body: `{ email, password, name }` → `{ token, user }`
- `POST /api/auth/login` — Body: `{ email, password }` → `{ token, user }`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- WebSocket: `/ws?matchId=<id>&since=<seq>`
  - Every delivery message must include: `{ type: "ball", seq: <increasingInteger>, ... }`
- `POST /api/matches/:id/predictions` — Body: `{ innings, over, bucket }` where `bucket` is `"0-5" | "6-10" | "11+"`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` — Body: `{ text }`
- `POST /api/matches/:id/ask` — Body: `{ question }` → `{ answer }`
- `POST /api/matches/:id/simulate` — Admin only

All protected routes use `Authorization: Bearer <token>`.

## 6. Non-Negotiable Security Rules

- Never expose credentials, passwords, tokens, or API keys in code, logs, screenshots, or documentation.
- Never print secret values or commit `.env` files or `.pem`/`.crt` CA key files.
- Never expose backend secrets through `VITE_*` variables.
- Always use parameterized SQL queries (`$1, $2, ...`).
- Always enforce TLS certificate verification (`rejectUnauthorized: true` with configured CA certificate). Never disable SSL validation.
- Never trust client-submitted scores, roles, points, or sequence numbers.
- Never perform destructive database operations without explicit user approval.
- Never modify other projects outside this repository.
- Never fabricate test results or backdate Git commits.
- Never commit, push, or deploy without explicit user approval.

## 7. Phase-by-Phase Development Workflow

For every phase:
1. Explain the concept and purpose.
2. Inspect existing files.
3. Explain the implementation plan.
4. Implement only the approved scope.
5. Run relevant automated tests.
6. Perform integration verification.
7. Fix discovered bugs.
8. Explain important code and design decisions.
9. Provide interview questions and answers.
10. Update documentation and `docs/AI_USAGE_LOG.md`.
11. Suggest a meaningful Git commit message.
12. Stop for approval before moving to the next phase.
