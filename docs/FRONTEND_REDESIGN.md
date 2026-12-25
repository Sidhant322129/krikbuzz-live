# Krikbuzz Live — Frontend Redesign & Production Hardening

Last updated: **23 December 2026**

## 1. Design Skills Read & Applied

All design skills were read from their installed project directories without reinstalling or executing the flagged `shadcn` skill or its scripts:

- **Impeccable** (`.agent/skills/impeccable/SKILL.md`, `reference/craft-floor.md`)
- **UI UX Pro Max** (`.agents/skills/ui-ux-pro-max/SKILL.md` + `scripts/search.py`)
- **Frontend Design** (`.agents/skills/frontend-design/SKILL.md`)
- **Design Taste Frontend** (`.agents/skills/design-taste-frontend/SKILL.md`)
- **Emil Design Engineering** (`.agents/skills/emil-design-eng/SKILL.md`)
- **Showcase Motion** (`.agents/skills/showcase-motion/SKILL.md`, `references/choreography.md`)
- **Web Design Guidelines** (`.agents/skills/web-design-guidelines/SKILL.md`, `references/command.md`)

## 2. Design System & Self-Hosted Fonts

Warm ivory light theme (`#F5F3EE`) is the first-visit default, paired with a full deep graphite dark mode (`#111312`) powered by Tailwind v4 `@custom-variant dark (&:where(.dark, .dark *));`.

- **Self-hosted SIL OFL variable WOFF2 fonts** (zero runtime Google Fonts / external requests):
  - `frontend/public/fonts/dm-sans-latin-wght-normal.woff2` (`36.9 KB`) + `dm-sans-OFL.txt`
  - `frontend/public/fonts/plus-jakarta-sans-latin-wght-normal.woff2` (`27.3 KB`) + `plus-jakarta-sans-OFL.txt`
  - Preloaded in `frontend/index.html` with `font-display: swap` and cached in service worker `krikbuzz-shell-v3`.
- **Offline verification (`scripts/verify-redesign-ui.mjs`)**: `loadedFonts: ["DM Sans", "Plus Jakarta Sans"]`, `externalRequests: []`, `consoleErrors: []`, `pageErrors: []`.

## 3. Complete 25-Item Motion Verification Matrix

All motion is GPU-composited (`transform`/`opacity` only, except the brief scoped user-triggered theme transition), deduplicated by `${matchId}:${cycleId}:${seq}` (never firing on initial load, backfill, or replay), and respects both `prefers-reduced-motion` and user `lowDataMode`/`motionReduced`.

| # | Animation | Status | Source File | Trigger | Duration | Reduced-Motion Behavior |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Initial dashboard reveal | Implemented | `MatchHeroScoreboard.tsx`, `PredictionPanel.tsx` | Mount | `240ms` `--kb-ease-out` | Instant (`0.01ms`) |
| 2 | Animated score digits | Implemented | `RollingScore.tsx` | Changed digit in live score | `260ms` `--kb-ease-out` | Instant |
| 3 | Cricket ball seam rotation | Implemented | `MatchHeroScoreboard.tsx` (`CricketBallOrb`) | New non-replayed live `seq > baselineSeq` | `420ms` `--kb-ease-out` | Suppressed |
| 4 | Delivery chip entrance | Implemented | `MatchHeroScoreboard.tsx` | New non-replayed live chip | `300ms` `--kb-ease-out` | Suppressed |
| 5 | Four boundary feedback | Implemented | `CricketEventRibbon.tsx`, `MatchHeroScoreboard.tsx` | Live `boundaryType === 'four'` | `2.6s` banner / `1.3s` sweep | Suppressed |
| 6 | Six celebration | Implemented | `CricketEventRibbon.tsx`, `MatchHeroScoreboard.tsx` | Live `boundaryType === 'six'` | `3.0s` banner / `1.15s` arc | Suppressed |
| 7 | Wicket impact | Implemented | `CricketEventRibbon.tsx`, `MatchHeroScoreboard.tsx` | Live `isWicket` | `3.4s` banner / `750ms` bails | Suppressed |
| 8 | Free-hit highlight | Implemented | `CricketEventRibbon.tsx`, `MatchHeroScoreboard.tsx` | Live `freeHitDelivery` | `2.4s` banner | Static pill only |
| 9 | Over completion | Implemented | `useCricketEventController.ts`, `CricketEventRibbon.tsx` | Live `isLegalDelivery && legalBallCount === 6` | `2.2s` banner | Suppressed |
| 10 | Innings transition | Implemented | `useCricketEventController.ts`, `CricketEventRibbon.tsx` | Live `inningsNumber` advance in same cycle | `3.6s` banner | Suppressed |
| 11 | Prediction selection | Implemented | `PredictionPanel.tsx` (`kb-animate-select`) | Bucket click | `190ms` `--kb-ease-spring` | Instant |
| 12 | Prediction locking | Implemented | `PredictionPanel.tsx` (`kb-animate-settle`) | Active over locked banner | `340ms` `--kb-ease-spring` | Instant |
| 13 | Settlement reward | Implemented | `PredictionPanel.tsx` (`kb-animate-settle`) | `lastOverSettled` WS event | `340ms` `--kb-ease-spring` | Instant |
| 14 | Leaderboard rank movement | Implemented | `LeaderboardCard.tsx` (FLIP `useLayoutEffect`) | Rank order change | `280ms` `--kb-ease-out` | Skipped explicitly |
| 15 | Streak progression | Implemented | `StreakCard.tsx` (`kb-animate-chip`) | `currentStreak` increment | `300ms` `--kb-ease-out` | Instant |
| 16 | Analytics transitions | Implemented | `MatchAnalyticsPanel.tsx` (`kb-animate-tab`) | Chart tab switch | `280ms` `--kb-ease-out` | Instant |
| 17 | Navigation indicator | Implemented | `AppShell.tsx`, `LiveMatchPreview.tsx` (`kb-animate-nav-indicator`) | Active section change | `200ms` `--kb-ease-out` | Instant |
| 18 | Theme transitions | Implemented | `useTheme.ts`, `index.css` (`.kb-theme-transition`) | User theme toggle click | `220ms` `--kb-ease-out` | Skipped explicitly |
| 19 | Button feedback | Implemented | `index.css` (`.kb-press`) | `:active` press | `110ms` `--kb-ease-out` | Instant |
| 20 | Dialog / popover transitions | Implemented | `PreferencesPopover.tsx`, `AppShell.tsx` (`kb-animate-popover`) | Open trigger (`origin-top-right`) | `170ms` `--kb-ease-out` | Instant |
| 21 | Commentary arrival | Implemented | `AiCommentaryFeed.tsx` (`kb-animate-enter`) | New live item (`cycleId:seq`) | `240ms` `--kb-ease-out` | Instant |
| 22 | AI answer reveal | Implemented | `AskTheMatchPanel.tsx` (`kb-animate-enter`, `kb-animate-popover`) | Answer / evidence toggle | `240ms` / `170ms` | Instant |
| 23 | Reconnection feedback | Implemented | `LiveMatchPreview.tsx`, `MatchHeroScoreboard.tsx`, `WhatDidIMissBanner.tsx` | Outage → `LIVE` recovery (`Back live` pill + banner) | `2.4s` pill / `240ms` banner | Static status only |
| 24 | Milestone celebration | Implemented | `LiveMatchPreview.tsx`, `useCricketEventController.ts` | Live batter crosses `50` or `100` in same cycle | `3.4s` / `3.8s` banner | Suppressed |
| 25 | Match completion result | Implemented | `MatchHeroScoreboard.tsx`, `ScorecardPanel.tsx` (`kb-animate-settle`) | `result` present | `340ms` `--kb-ease-spring` | Instant |

## 4. Performance Optimization (Before vs After)

- **Before**: Single monolithic JS chunk `549.81 kB` (`155.49 kB` gzip) triggering Vite >500 kB warning.
- **Top contributors identified**: `react-dom` (`653 KB` unminified), `frontend` app code (`321 KB`), `zod` (`249 KB`, pulled via `@krikbuzz/shared`), `react-router` (`86 KB`), `lucide-react` (`28.6 KB`).
- **Optimizations applied**:
  - Route-level `React.lazy` + `<Suspense>` for `LoginPage`, `SignupPage`, and `NotFoundPage`.
  - Below-the-fold panel `React.lazy` + `<Suspense>` for `MatchAnalyticsPanel`, `ScorecardPanel`, `FanChatPanel`, `AskTheMatchPanel`, and `InningsSummaryCard` (shared WebSocket stays eagerly mounted in `LiveMatchPreview`).
  - Long-term cacheable vendor chunks (`react-vendor`, `zod-vendor`, `icons-vendor`) in `frontend/vite.config.ts`.
  - `React.memo` on `AtTheCreaseCard` and `CricketBallOrb`.
- **After (`vite build`, `3.99s`, zero chunk warnings)**:
  - Entry app chunk `index-*.js`: **`117.90 kB` (`31.16 kB` gzip)** — **78.6% smaller initial app bundle**
  - `react-vendor`: `262.20 kB` (`83.19 kB` gzip)
  - `zod-vendor`: `92.73 kB` (`26.44 kB` gzip)
  - `icons-vendor`: `23.09 kB` (`5.16 kB` gzip)
  - Lazy chunks: `MatchAnalyticsPanel` (`13.94 kB`), `ScorecardPanel` (`13.80 kB`), `AskTheMatchPanel` (`11.58 kB`), `FanChatPanel` (`10.47 kB`), `SignupPage` (`5.28 kB`), `LoginPage` (`4.05 kB`), `InningsSummaryCard` (`2.38 kB`), `NotFoundPage` (`0.99 kB`).

## 5. Root Tooling Correction

- Added `.agent/**` and `.agents/**` ignores to `eslint.config.js` (no app source/test/script ignored, no lint rules weakened).
- Added `.agent`, `.agents`, `design-reference`, and `skills-lock.json` to `.prettierignore`.
- **Recommendation**: Keep `.agent/` and `.agents/` local-only (or add them to `.gitignore` if you do not intend to commit third-party agent skills to the repository). Existing installed skills were preserved untouched.

## 6. Verification Results

- **`npm run typecheck`**: PASS (`@krikbuzz/shared`, `@krikbuzz/backend`, `@krikbuzz/frontend`)
- **`npm run lint`**: PASS (0 errors, 0 warnings from repo root)
- **`npm run format:check`**: PASS (`All matched files use Prettier code style!`)
- **`npm run test`**: PASS — **127/127** (`shared` 24/24, `backend` 84/84, `frontend` 19/19)
- **`npm run build`**: PASS (zero warnings)
- **`npm audit` & `npm audit --omit=dev`**: PASS (`found 0 vulnerabilities`)
- **`npm run benchmark:ws`**: PASS (`50×30 = 1,500/1,500`, `0` missing/dup/out-of-order, `p50: 3.288ms`, `p95: 11.668ms`, `p99: 27.203ms`, `max: 27.557ms`, `over1000Ms: 0`)
- **`npm run test:integration` (`krikbuzz_test@127.0.0.1:55432`)**: PASS (20x duplicate race, 50-fan concurrency P99 `255.2ms`, first-delivery wide/nb lock, 9 settlement combos + 5x concurrent idempotent, rollback, cycle isolation, chat `5/10s` limiter + `422` moderation + pagination, admin RBAC `401`/`403`)
- **`npx playwright test` (`krikbuzz_test`, port `3119`)**: PASS (**7/7**, `9.7s`) — updated `auth.spec.ts`, `live-match.spec.ts`, `predictions.spec.ts`, and `smoke.spec.ts` to match the warm-light default, `'Leaderboard'` heading, and dropdown account menu (`aria-label="Account menu for ${user.name}"`).
- **`npm run test:e2e:live` (`krikbuzz_test`, port `3129`)**: PASS (**1/1**, `10.1s` / `6.3s` test) — dual-browser offline outage of 6+ deliveries recovered cleanly with zero page errors and single deduped `What Did I Miss?` banner.
- **Playwright 10-Viewport + Font + A11y Audit (`scripts/verify-redesign-ui.mjs`)**: PASS (`320`, `360`, `375`, `390`, `414`, `768`, `1024`, `1280`, `1440`, `1920` — `0` horizontal overflow, `0` buttons without name, `0` images without alt, `0` unlabeled inputs, `0` duplicate IDs, skip link & `h1` present, `0` external requests, `0` console/page errors).

### Visual Artifacts (`docs/screenshots/frontend-redesign/`)

- Before: `before/live-dark-1440.png`, `before/live-light-1440.png`, `before/live-dark-375.png`, `before/scorecard-dark-1440.png`, `before/scorecard-dark-375.png`, `before/login-dark-1440.png`, `before/login-light-1440.png`, `before/signup-dark-375.png`
- After: `after/hero-light-1440.png`, `after/hero-dark-1440.png`, `after/hero-light-375.png`, `after/live-light-1440.png`, `after/live-dark-1440.png`, `after/live-light-768.png`, `after/live-light-375.png`, `after/analytics-overs-light-1440.png`, `after/analytics-worm-light-1440.png`, `after/scorecard-light-1440.png`, `after/login-light-1440.png`, `after/auth-prefs-dark-1440.png`, `after/chat-ask-dark-1440.png`
- Interaction recording: `after/interactions-demo.webm` (`643.5 KB`)

## 7. Multi-Page Product Architecture (Phase 2)

Replaced the single mega-long homepage with a persistent multi-page sports intelligence platform keeping **one shared `<MatchLayout>` / `<MatchSessionProvider>` and single WebSocket stream** mounted above `<Outlet />`:

| Route | Page | Primary Experience | Contextual Sidebar |
| --- | --- | --- | --- |
| `/` & `/matches/:matchId` | `LiveOverviewPage` | Concise 3-row command centre: Hero + Prediction Ticket, Crease + Compact Run Flow + Podium/Streak, Latest 4 Commentary + Quick Links | TV Scoreboard Focus Mode (`F`) + Fullscreen API |
| `/matches/:matchId/scorecard` | `ScorecardPage` | Full MCC-reconciled batting/bowling tables with clickable players (`PlayerDetailDrawer`) | Partnership, Top Scorer, Best Bowling, Phase Scoring |
| `/matches/:matchId/commentary` | `CommentaryPage` | Full over-grouped collapsible timeline, sticky filters (`All`, `Wickets`, `4s / 6s`, `Sixes`, `AI`), expandable deliveries | At the crease, Last completed over, Recent wickets, Highlights |
| `/matches/:matchId/analytics` | `AnalyticsPage` | Full charts with **real data-range zoom** (`All`, `PP 1–6`, `Mid 7–15`, `Death 16–20`, Zoom In/Out/Reset), **Historical Replay** (`Play`/`Pause`/`Prev`/`Next`/`1×–2×`/`Key moment`), Partnerships breakdown, Expand modal | Key insights (scoring rate, last 5 overs, boundaries, extras), Highest over, Wickets by phase, Largest partnership |
| `/matches/:matchId/predictions` | `PredictionsPage` | Dedicated Prediction Ticket, server lock, settlement, history | Streak card, Personal performance, Scoring rules, Leaderboard link |
| `/matches/:matchId/leaderboard` | `LeaderboardPage` | Top-3 Podium + complete server-ordered standings (up to 50 rows) | Streak card, Scoring rules, Predict CTA |
| `/matches/:matchId/chat` | `ChatPage` | ~68% dedicated live community chat with preserved drafts & accessible composer (Ask AI removed from beside Chat) | Compact graphite live score, Last 6 deliveries, Partnership, Predict link |
| `/matches/:matchId/ask` | `AskPage` | ~68% dedicated English & Hinglish AI Assistant with categorized chips, voice input, TTS, persistent drafts & history | Live score context, At the crease, Compact match highlights |

### Mobile Navigation (`<lg`)

5-tab bottom navigation (`Live`, `Scorecard`, `Predict`, `Chat`, **`More`**) where `More` opens an accessible bottom sheet linking to `Commentary`, `Analytics`, `Leaderboard`, and `Ask AI`.

### Latest Verification Summary (Multi-Page Architecture)

- **`npm run typecheck`**: PASS
- **`npm run lint`**: PASS (`0` errors, `0` warnings across entire repo root)
- **`npm run format:check`**: PASS
- **`npm run test`**: PASS — **129/129** (`shared` 24/24, `backend` 84/84, `frontend` 21/21 incl. `AppRoutes.test.tsx`)
- **`npm run build`**: PASS (`0` warnings, `4.17s`, `15` lazy chunks)
- **`npm run benchmark:ws`**: PASS (`1,500/1,500`, `0` missing/dup/out-of-order, `p50: 2.836ms`, `p95: 4.361ms`, `p99: 5.193ms`, `max: 6.801ms`)
- **`npm run test:integration`**: PASS (`krikbuzz_test@127.0.0.1:55432`, 50-fan P99 `276.47ms`, chat burst/moderation, admin RBAC)
- **`npx playwright test --workers=2`**: PASS (**7/7**, `9.9s`)
- **`npm run test:e2e:live`**: PASS (**1/1**, `7.7s` test / `10.6s` total)
- **Multi-page Playwright Audit (`docs/screenshots/multipage/`)**: PASS across all 11 viewports (`320`, `360`, `375`, `390`, `414`, `720` 200%-zoom, `768`, `1024`, `1280`, `1440`, `1920`) — `0` overflow, `0` console/page errors. (Note: static-file mock server has no `/ws` endpoint, so `useMatchStream` retried WS backoff during the mock script; exact single-WS persistence against a live `/ws` server is enforced structurally by the single `<MatchLayout>` wrapper.)

## 8. Remaining External / Deployment Blockers

- Public single-origin Render deployment & public `wss://` 50-client benchmark (`Phase 9`) remain pending external hosting setup.
- Live Web Push delivery (`B2`) requires `web-push` transport + `VAPID_*` keys over HTTPS.
- 100% free-tier Gemini live commentary coverage remains blocked by free-tier daily quota (`~2.08%` at 6-ball batching); fallback commentary is explicitly labeled.

## 9. Responsive Layout Optimization & UI Engineering Refinement (Phase 3)

Last updated: **24 December 2026**

### All Eight Design Skills Applied

- **Impeccable** (`.agent/skills/impeccable/SKILL.md`, `reference/craft-floor.md`) — Audited empty-space voids, eliminated nested cards (`AskTheMatchPanel`), tightened rhythm, fixed `+78px` hero live-update shift, and polished guest leaderboard CTA hierarchy.
- **UI UX Pro Max** (`.agents/skills/ui-ux-pro-max/SKILL.md`) — Preserved 4px/8px rhythm, AA light/dark contrast, balanced gutters, touch targets, and chart sizing without altering the approved identity.
- **Frontend Design** (`.agents/skills/frontend-design/SKILL.md`) — Kept one unmistakable emerald CTA per zone, trimmed redundant headings/link bars, and maintained crisp editorial typography.
- **Design Taste Frontend** (`.agents/skills/design-taste-frontend/SKILL.md`) — Replaced equal-row 3-column bento coupling with asymmetric 8-col / 4-col independent vertical stacks and compact horizontal player strip.
- **shadcn/ui Design Conventions** (read-only static references: `.agents/skills/shadcn/rules/{styling,composition,forms,icons,chat,base-vs-radix}.md` — zero dynamic scripts/commands executed) — Extracted reusable primitives (`DashboardPrimitives.tsx`), switched to content-hugging chat bubbles (`w-fit max-w-[78%]`), `EmptyState`, `StatTile`, `SectionHeader`, `CardHeaderAction`, `size-*`, and `gap-*` flow.
- **Emil Design Engineering** (`.agents/skills/emil-design-eng/SKILL.md`) — Kept 110ms `.kb-press` feedback, compositor-only transitions, `IntersectionObserver` top-guard for sticky ticker, and zero dashboard re-animation on ball arrival.
- **Showcase Motion** (`.agents/skills/showcase-motion/SKILL.md`, `references/choreography.md`) — Fixed `CricketEventRibbon` inside a reserved `min-h-[44px]` slot inside `MatchHeroScoreboard` (`liveUpdateShift: 78px → 0px`).
- **Web Design Guidelines** (`.agents/skills/web-design-guidelines/SKILL.md`, `references/command.md`) — Audited labels, keyboard access, reduced motion, sticky clearance, tabular numerals, truncation (`lg:grid-cols-2 xl:grid-cols-3` on `AtTheCreaseCard`), and `battingCode` cricket accuracy during 2nd innings chase.

### Before vs After Measurements (`1440×900`, real preview `http://127.0.0.1:3029`)

| Metric | Before | After | Delta |
| --- | --- | --- | --- |
| `mainWidth` | `1280px` | `1440px` (`max-w-[1480px]`) | `+160px` |
| `headerHeight` | `73px` | `69px` | `-4px` |
| `scrollHeight` (Overview) | `1629px` | `1279px` | **`-350px (-21.5%)`** |
| `liveUpdateShift` (Hero height) | `398px → 476px` (`+78px`) | `442px → 442px` | **`0px`** |
| `playersToCommentary` gap | `229px` | `20px` | **`-209px`** |
| `predictToAnalytics` gap | `141px` | `20px` | **`-121px`** |
| `analyticsToLeaderboard` gap | `361px` | `20px` | **`-341px`** |
| `columnBalanceDelta` (left vs right) | Uncoupled voids | `85px` (before `InningsSummaryCard`) | Balanced |
| Compact Overview Chart | `357×210` (`1.70:1`) | `411×220` (`1.87:1`; `1920px`: `424×220` / `1.93:1`) | Balanced `~2:1` |
| Detailed Analytics Chart | Fixed `210px` height | `992×350` (`2.83:1`) | Responsive widescreen |
| Mobile Chart (`390×844`) | `314×210` (`1.50:1`) | `338×210` (`1.61:1`; `320px`: `268×180` / `1.49:1`) | Bounded `~4:3–1.6:1` |
| WS connections across 8 routes | `1 → 1` | `1 → 1` | `0` extra sockets |
| Overflows / Clipped (`320–2560px`, 13 vps) | `0 / 0` | `0 / 0` | Clean |

### Visual Artifacts (`docs/screenshots/layout-optimization/`)

- `before/` & `after/`: 13-viewport `metrics.json`, light & dark desktop/fold/mobile screenshots across Overview, Scorecard, Commentary, Analytics, Predictions, Leaderboard, Chat, Ask AI, Login, and Signup.

### Latest Verification Results (24 December 2026)

- **`npm run typecheck`**: PASS
- **`npm run lint`**: PASS (`0` errors, `0` warnings)
- **`npm run format:check`**: PASS
- **`npm run test`**: PASS — **129/129** (`shared` 24/24, `backend` 84/84, `frontend` 21/21)
- **`npm run build -w @krikbuzz/frontend`**: PASS (`5.25s`, `0` chunk warnings; entry `162.34 kB` / `40.52 kB` gzip)
- **`npx playwright test --workers=2` (`krikbuzz_test`, port `3119`)**: PASS (**7/7**, `12.4s`)
- **`npm run test:e2e:live` (`krikbuzz_test`, port `3129`)**: PASS (**1/1**, `9.9s` test / `13.7s` total)
- **13-Viewport Live Browser Audit (`http://127.0.0.1:3029`)**: PASS (`320x568` through `2560x1440`, `0` overflow, `0` clipped, `0` console/page errors, `wsDelta: 0`, `heroShift: 0px`)

---

## Phase 1 Addendum — Navigation & Interaction Correctness (24 December 2026)

- **Ask AI Evidence Navigation**: Replaced dead `#section-scorecard` links in `AskTheMatchPanel.tsx` with encoded React Router links (`/matches/:matchId/scorecard#section-scorecard`) passing `evidence.verifiedThroughSeq`, honest live-scorecard delta notice on `ScorecardPage.tsx`, and post-lazy-load focus on `#scorecard-heading` (`tabIndex={-1}`).
- **Guest Q&A History Preservation**: Updated `AskTheMatchPanel.tsx` so history clears only on a signed-in → signed-out transition rather than every guest remount.
- **What Did I Miss & Targeted Commentary Lookup**: Wired missed delivery chips to `/matches/:matchId/commentary?seq=N` using one bounded lookup (`limit=1&beforeSeq=N+1`), collapsed-over override, temporary filter bypass, row highlight/focus, and an honest unavailable notice for earlier-cycle or missing deliveries (never substituting another delivery).
- **Route-Aware Return to Live**: Navigates to the match overview when invoked off-home, scrolls and focuses `#live-match-heading` (`tabIndex={-1}`) respecting reduced motion, and preserves the single WebSocket stream and drafts.
- **Keyboard Shortcuts (`1–5` & `F`)**: Added one persistent `1–5` listener in `MatchLayout.tsx` (1 Live, 2 Scorecard, 3 Analytics, 4 Predictions, 5 Chat), ignoring editable fields, modifiers, repeats, and open dialogs/menus; hardened `F` in `LiveOverviewPage.tsx`; updated `PreferencesPopover.tsx` hints (`1–5 Switch pages`, `F Focus (Live)`).
- **Verified**: `136/136` unit/API tests, `10/10` Playwright E2E (`7/7` existing + `3/3` `navigation.spec.ts`), `1/1` live dual-browser reconnect (`9.0s`), and `krikbuzz-links.mjs` (`Unique issues: 0` on `index-8DCUCgNg.js`).
