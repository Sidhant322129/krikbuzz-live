# Phase 1.2.1 Verification Report — Security Remediation & Foundation Verification

**Date (IST):** 2026-12-22
**Status:** Verified and **not yet committed** (awaiting user approval)

---

## 1. Security Remediation Summary

- **Original finding:** `GHSA-mrhx-c7xc-m3w5` (High severity) — `zod <4.6.6` vulnerable to memory exhaustion on oversized constrained collections.
- **Root cause:** Both `@krikbuzz/shared` and `@krikbuzz/backend` declared `"zod": "^3.24.2"`, resolving to `zod@3.25.76`.
- **Fix applied:** Upgraded both workspaces to `"zod": "^4.6.7"` (resolved to `zod@4.6.7` deduped at root). Migrated `healthResponseSchema` in `shared/src/api.ts` to idiomatic Zod v4 `z.strictObject({ status: z.literal('ok') })`. Did **not** use `npm audit fix --force`, unsafe casts, or strict-mode suppressions.
- **Additional hardening:**
  - Added static-asset extension / `/assets/` exclusion to Express SPA fallback so missing `.js`/`.css` assets return `404` JSON instead of `200 index.html`.
  - Removed `overflow-x: hidden` from `frontend/src/index.css` and `AppShell.tsx` so browser tests detect real layout overflow.
  - Added regression tests covering Zod v4 strict schema rejection, `loadEnv` invalid port/env rejection, `413` oversized JSON handling, and recursive logger redaction.
  - Added `npm run format:check` and `npm audit --omit=dev` to `.github/workflows/ci.yml`.
- **Verification:** `npm audit --omit=dev` → **`found 0 vulnerabilities`** (exit code `0`).

---

## 2. Clean Reproducible Installation (Temp Directory)

Copied repo into `$env:TEMP\krikbuzz-clean-check` excluding `node_modules`, `dist`, `.git`, coverage, Playwright outputs, and any `.env`/`.crt`/`.pem`/`.log` files, then ran:

| Command | Exit Code | Result |
| --- | --- | --- |
| `npm ci` | `0` | Added 411 packages, audited 421 packages in 10s |
| `npm run lint` | `0` | 0 errors, 0 warnings |
| `npm run typecheck` | `0` | `shared`, `backend`, `frontend` passed strict TypeScript |
| `npm run format:check` | `0` | All matched files use Prettier code style |
| `npm run test` | `0` | **21/21 passed** (`shared`: 4/4, `backend`: 12/12, `frontend`: 5/5) |
| `npm run build` | `0` | Built `shared/dist`, `backend/dist`, `frontend/dist` |
| `npm audit --omit=dev` | `0` | **`found 0 vulnerabilities`** |

---

## 3. Production & Security Verification

- `GET /api/health` → `200 application/json; charset=utf-8`, `{"status":"ok"}`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `X-Request-Id` present, `X-Powered-By` hidden.
- `GET /api/missing` → `404 application/json; charset=utf-8` JSON error (never HTML).
- `GET /assets/missing.js` → `404 application/json; charset=utf-8` JSON error (never HTML).
- `GET /` & `GET /some/spa/route` → `200 text/html; charset=utf-8` SPA fallback.
- Git history scan (`git log -p --all`) → **clean** (zero matches).
- Compiled `frontend/dist` scan → **clean** (zero secret patterns or backend env names).

---

## 4. Playwright Browser Verification (Chromium)

Executed `npx playwright test` against the real production server (`NODE_ENV=production PORT=3105`):

- **3/3 passed (4.9s)**, `PW_EXIT=0`
- Viewports tested for zero horizontal overflow: `320px`, `375px`, `768px`, `1024px`, `1440px`, `1920px`
- Verified real `API Connected` state, zero console/page errors, dark→light toggle, keyboard focus + `Enter` activation, theme persistence across full reload, `Backend Unavailable` state on HTTP `503`, and recovery on **Retry**.

### Screenshots Captured (`docs/screenshots/phase-1-2/`)
- `docs/screenshots/phase-1-2/home-dark-320.png`
- `docs/screenshots/phase-1-2/home-dark-375.png`
- `docs/screenshots/phase-1-2/home-dark-768.png`
- `docs/screenshots/phase-1-2/home-dark-1440.png`
- `docs/screenshots/phase-1-2/home-light-1280.png`
- `docs/screenshots/phase-1-2/home-error-375.png`

---

## 5. Remaining Limitations
- GitHub Actions workflow (`.github/workflows/ci.yml`) has been verified locally in structure and matching commands, but has **not** yet run remotely on GitHub (not pushed).
- `eslint@9.39.5` shows an upstream deprecation warning; deferred out of scope for Phase 1.2.1.
- 5 dev-only vulnerabilities remain in indirect tooling dependencies (`npm audit` without `--omit=dev`); production dependencies have **0 vulnerabilities**.
- Phase 2+ features (PostgreSQL, Auth/JWT/RBAC, cricket engine, WebSockets, predictions, chat, Gemini AI) are intentionally not implemented yet.
