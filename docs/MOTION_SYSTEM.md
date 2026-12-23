# Motion System — Krikbuzz Live

Grounded in the `showcase-motion` choreography principles. Every animation uses GPU-composited properties (`transform`, `opacity`, `stroke-dashoffset`) so real-time WebSocket scoring updates are never blocked.

## Timing & Easing Tokens

| Token | Value | Usage |
| --- | --- | --- |
| `--kb-dur-press` | `110ms` | Button tactile scale feedback (`.kb-press`) |
| `--kb-dur-hover` | `150ms` | Border, background, and color transitions |
| `--kb-dur-move` | `320ms` | Panels, banners, dropdowns, modals |
| `--kb-dur-section` | `420ms` | Section and tab state transitions |
| `--kb-dur-scene` | `580ms` | Showcase scene transitions |
| `--kb-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Arrivals & dismissals |
| `--kb-ease-spring` | `cubic-bezier(0.34, 1.35, 0.64, 1)` | Delivery chip pop |
| `--kb-ease-camera` | `cubic-bezier(0.65, 0, 0.35, 1)` | FOUR directional light sweep |

## Cricket Event Choreography (`useCricketEventController`)

- **Deduplication key:** `${matchId}:${cycleId}:${seq}` stored in a bounded 200-entry `Set`.
- **Historical safety:** Strictly ignores `ball.replayed === true` and `ball.seq <= baselineSeq`.
- **Non-blocking & non-stacking:** Newer events cleanly clear the prior timeout and replace the inline `CricketEventRibbon`.
- **Events:**
  - **FOUR:** Sky-blue directional sweep + `Zap` badge (`2.6s`).
  - **SIX:** Gold trajectory arc SVG (`stroke-dashoffset`) + `MAXIMUM SIX` ribbon (`3.0s`).
  - **WICKET:** Crimson shake + animated flying bails SVG (`3.4s`).
  - **FREE HIT:** Violet highlight badge (`2.4s`).

## Accessibility & User Controls

- Honors OS `@media (prefers-reduced-motion: reduce)`.
- Honors in-app **Event Celebrations**, **Reduce Motion**, and **Low-Data Mode** toggles stored safely in `localStorage` (`krikbuzz-prefs-v1`). When disabled, `document.documentElement.dataset.motion = 'off'` globally suppresses animations and transitions.
- Zero audio autoplay.
- Standalone silent interactive product showcase lives outside the production bundle at [docs/showcase/index.html](./showcase/index.html).
