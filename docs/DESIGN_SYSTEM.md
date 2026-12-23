# Design System — Krikbuzz Live

All design tokens live in [frontend/src/index.css](../frontend/src/index.css) as CSS custom properties supporting synchronized dark and light themes.

## Color Tokens

| Token | Dark (`#080D16`) | Light (`#F4F6F9`) | Purpose |
| --- | --- | --- | --- |
| `--kb-bg` | `#080d16` | `#f4f6f9` | Canvas background |
| `--kb-surface` | `#101925` | `#ffffff` | Primary card & panel surface |
| `--kb-surface-elevated` | `#162231` | `#f8fafc` | Nested cards, popovers, table headers |
| `--kb-surface-muted` | `#131e2c` | `#edf1f6` | Inputs, quiet buttons, muted rows |
| `--kb-border` | `#223044` | `#d7e0ea` | Default crisp hairline borders |
| `--kb-border-strong` | `#31435c` | `#bcc8d6` | Interactive inputs & active outlines |
| `--kb-text` | `#f5f7fa` | `#0b1320` | Primary high-contrast copy |
| `--kb-text-secondary` | `#cbd5e1` | `#334155` | Secondary readable copy |
| `--kb-text-muted` | `#93a4ba` | `#526378` | Metadata & labels |
| `--kb-accent` | `#24d69a` | `#047857` | Brand, LIVE indicator, primary CTA |
| `--kb-blue` | `#60a5fa` | `#2563eb` | AI intelligence & info accents |
| `--kb-four` | `#38bdf8` | `#0284c7` | Boundary FOUR outcome |
| `--kb-six` | `#fbbf24` | `#b45309` | Maximum SIX outcome & podium gold |
| `--kb-wicket` | `#fb5b68` | `#be123c` | WICKET & critical alerts |
| `--kb-freehit` | `#a78bfa` | `#7c3aed` | Free-hit & no-ball markers |

## Typography

- **Font stack:** `'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
- **Tabular numerals:** `.kb-num` (`font-variant-numeric: tabular-nums`) applied to every score, over, run rate, economy, strike rate, sequence number, and leaderboard metric to prevent layout shift during live updates.
- **Scale:** Hero score `text-5xl sm:text-6xl font-extrabold`, section headings `text-base font-bold`, eyebrow tags `text-[10px] font-bold uppercase tracking-wider`.

## Elevation & Spacing

- Consistent 4px/8px Tailwind spacing rhythm.
- Subtle depth tokens `--kb-shadow-sm`, `--kb-shadow-md`, `--kb-shadow-lg`.
- Focus-visible rings: `2px solid var(--kb-accent)` with `2px` offset (WCAG 2.2 AA).
- Touch targets: `min-h-[44px]` on mobile controls and `min-h-[54px]` on bottom navigation tabs.

## Brand Identity

- **Component:** `frontend/src/components/BrandMark.tsx`
- **Assets:** `frontend/public/icon.svg`, `frontend/public/manifest.webmanifest`
- Combines a geometric **K** monogram, dashed cricket ball seam arc, and emerald live signal node.
