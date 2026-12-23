# Frontend Architecture — Krikbuzz Live

## Component & Module Layout

- **Design Tokens & Motion:** `frontend/src/index.css`
- **Brand Identity:** `frontend/src/components/BrandMark.tsx`, `frontend/public/icon.svg`, `frontend/public/manifest.webmanifest`
- **Shell & Routing:** `frontend/src/components/AppShell.tsx`, `frontend/src/App.tsx`, `frontend/src/pages/{HomePage,LoginPage,SignupPage,NotFoundPage}.tsx`
- **Real-Time Stream & State:**
  - `frontend/src/hooks/useMatchStream.ts` — Single active WebSocket per match with contiguous gap recovery & live buffering (unchanged core correctness).
  - `frontend/src/hooks/useCricketEventController.ts` — Deduplicated, replay-safe inline celebration controller.
  - `frontend/src/hooks/usePreferences.ts` — Safe persisted preferences (`celebrationsEnabled`, `lowDataMode`, `motionReduced`, `focusMode`).
  - `frontend/src/hooks/useTheme.ts` — Persisted dark/light mode toggle.
- **Utilities:**
  - `frontend/src/lib/delivery.ts` — Semantic broadcast outcome chip metadata.
  - `frontend/src/lib/share-scorecard.ts` — Canvas PNG scorecard export + Web Share API fallback.
  - `frontend/src/lib/offline-scorecard.ts` — Bounded IndexedDB public scorecard snapshot (never caches auth tokens or private API responses).
- **UI Modules:**
  - `LiveMatchPreview.tsx` — Broadcast hero scoreboard, compact scroll ticker, active batters/bowler/partnership strip, event ribbon, focus mode, keyboard shortcuts (`1–6`, `F`), mobile 5-tab bottom navigation.
  - `CricketEventRibbon.tsx` — Animated Wicket/Bail SVG, SIX trajectory arc, FOUR directional sweep.
  - `PreferencesPopover.tsx` — Accessible preferences dialog & shortcut guide.
  - `Skeletons.tsx` — Layout-matching shimmer skeletons.
  - `ScorecardPanel.tsx` — MCC-reconciled tables with visual partnership bars.
  - `MatchAnalyticsPanel.tsx` — Zero-dependency SVG Worm, Manhattan, Momentum charts + Table + Replay Scrubber.
  - `PredictionPanel.tsx` / `LeaderboardCard.tsx` — Transactional over predictions, community splits, top-3 podium & rank deltas.
  - `AiCommentaryFeed.tsx` — Over-separated ball-by-ball timeline with honest AI/fallback labels.
  - `AskTheMatchPanel.tsx` — Grounded EN/Hinglish Q&A with Voice Ask (EN/HI) & optional TTS.
  - `FanChatPanel.tsx` — Moderated real-time chat with quick reactions & event separators.
  - `WhatDidIMissBanner.tsx` — Reconnect catch-up summary with cycle/innings segmentation.
  - `WicketAlertsToggle.tsx` — Progressive Web Push opt-in (auto-hidden when VAPID is unconfigured).
- **Service Worker:** `frontend/public/sw.js` (`krikbuzz-shell-v2`) caches only the public app shell and static assets.

## Real-Time Safety Guarantees

1. WebSocket message parsing and sequence advancement happen identically regardless of animations or low-data mode.
2. Focus Mode hides secondary panels visually without tearing down or duplicating the match WebSocket connection.
3. Keyboard shortcuts ignore events when focus is inside `input`, `textarea`, `select`, or `contentEditable` elements.
