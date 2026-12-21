# krikbuzz-live
Real-time cricket match centre with AI-powered commentary, live predictions, fan chat and resilient WebSocket streaming.

---

## Project Status

- **Current phase:** Phase 1.1 — Foundation Preparation (documentation, governance, environment audit)
- **Target submission:** 27 December 2026 (internal: 6:00 PM IST; final: 11:59 PM IST)
- **Operational target:** Through 31 January 2027

## Planned Architecture

- **Frontend:** React, TypeScript (strict), Vite, Tailwind CSS, React Router, TanStack Query, Zustand, Lucide React, Recharts
- **Backend:** Node.js, Express, TypeScript (strict), native WebSocket (`ws`), PostgreSQL (`pg`), Redis (`redis`), Zod, JWT, `bcryptjs`, Helmet
- **AI:** Official Google Gemini SDK (`gemini-3.5-flash-lite`) for asynchronous commentary, chat moderation, and grounded *Ask the Match*
- **Data:** Supabase PostgreSQL (Mumbai, Shared Session Pooler, port 5432, strict TLS) + Redis (`redis://127.0.0.1:6379` locally)
- **Deployment:** Single public origin on Render (serving compiled React SPA, `/api/*`, and `/ws`)

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the system diagram and folder structure.

## Documentation

- [AGENTS.md](./AGENTS.md) — Engineering rules, API contract, security rules, and phase workflow
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Proposed architecture diagram and monorepo layout
- [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) — M1–M7, G1–G2, Bonus, Differentiating features, and Requirements Traceability Matrix
- [docs/ROADMAP.md](./docs/ROADMAP.md) — Phase-by-phase delivery plan
- [docs/TEST_PLAN.md](./docs/TEST_PLAN.md) — Testing layers, exit gates, and edge cases
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) — Transparent log of AI-assisted work

## Environment Setup (Templates Only)

Copy the example templates when starting Phase 1.2+ (never commit real `.env` files or certificates):

- `backend/.env.example` → `backend/.env`
- `frontend/.env.example` → `frontend/.env`

## License

See [LICENSE](./LICENSE).
