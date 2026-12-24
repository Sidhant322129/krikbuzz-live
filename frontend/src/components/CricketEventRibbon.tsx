import { Award, Flag, ShieldAlert, Sparkles, Zap } from 'lucide-react';
import type { ActiveCricketEvent } from '../hooks/useCricketEventController';

interface CricketEventRibbonProps {
  event: ActiveCricketEvent;
}

/**
 * Animated original cricket wicket & flying bails SVG (pure CSS transform/opacity).
 */
function AnimatedWicketIcon() {
  return (
    <svg
      width="32"
      height="28"
      viewBox="0 0 36 30"
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      {/* Three stumps */}
      <g className="kb-animate-stump-shake">
        <rect x="8" y="10" width="3" height="18" rx="1.5" fill="currentColor" />
        <rect x="16.5" y="10" width="3" height="18" rx="1.5" fill="currentColor" />
        <rect x="25" y="10" width="3" height="18" rx="1.5" fill="currentColor" />
      </g>
      {/* Flying bails */}
      <rect
        x="7"
        y="6.5"
        width="9"
        height="2.6"
        rx="1.3"
        fill="currentColor"
        className="kb-animate-bail-left"
      />
      <rect
        x="20"
        y="6.5"
        width="9"
        height="2.6"
        rx="1.3"
        fill="currentColor"
        className="kb-animate-bail-right"
      />
    </svg>
  );
}

/**
 * Trajectory arc SVG for SIX celebration.
 */
function SixTrajectoryArc() {
  return (
    <svg
      width="42"
      height="24"
      viewBox="0 0 48 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M4 24C14 4 32 4 44 20"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        className="kb-animate-six-arc"
      />
      <circle cx="44" cy="20" r="3" fill="currentColor" />
    </svg>
  );
}

/**
 * Non-intrusive, broadcast-style event ribbon rendered inline inside the scoreboard.
 * Never blocks controls, never obscures score numbers, never uses full-screen overlays.
 */
export function CricketEventRibbon({ event }: CricketEventRibbonProps) {
  const toneClass =
    event.kind === 'wicket'
      ? 'border-[var(--kb-wicket)]/50 bg-[var(--kb-wicket-soft)] text-[var(--kb-wicket-text)]'
      : event.kind === 'six'
        ? 'border-[var(--kb-six-text)]/40 bg-[var(--kb-six-soft)] text-[var(--kb-six-text)]'
        : event.kind === 'four'
          ? 'border-[var(--kb-four-text)]/40 bg-[var(--kb-four-soft)] text-[var(--kb-four-text)]'
          : event.kind === 'free_hit'
            ? 'border-[var(--kb-freehit)]/45 bg-[var(--kb-freehit-soft)] text-[var(--kb-freehit)]'
            : event.kind === 'innings_end'
              ? 'border-[var(--kb-four-text)]/45 bg-[var(--kb-four-soft)] text-[var(--kb-four-text)]'
              : 'border-[var(--kb-accent)]/45 bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]';

  return (
    <div
      key={event.id}
      role="status"
      aria-live="polite"
      className={`kb-animate-event-banner relative flex min-h-[42px] w-full items-center justify-between gap-3 overflow-hidden rounded-xl border px-3.5 py-2 ${toneClass}`}
    >
      {event.kind === 'four' && (
        <span
          aria-hidden="true"
          className="kb-animate-sweep-four pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-sky-400/25 to-transparent"
        />
      )}
      <div className="relative flex items-center gap-3">
        {event.kind === 'wicket' ? (
          <AnimatedWicketIcon />
        ) : event.kind === 'six' ? (
          <SixTrajectoryArc />
        ) : event.kind === 'four' ? (
          <Zap className="h-5 w-5 shrink-0" aria-hidden="true" />
        ) : event.kind === 'free_hit' ? (
          <Sparkles className="h-5 w-5 shrink-0" aria-hidden="true" />
        ) : event.kind === 'fifty' || event.kind === 'century' ? (
          <Award className="h-5 w-5 shrink-0" aria-hidden="true" />
        ) : event.kind === 'over_complete' || event.kind === 'innings_end' ? (
          <Flag className="h-5 w-5 shrink-0" aria-hidden="true" />
        ) : (
          <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
        )}
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <span className="text-sm font-extrabold tracking-wider uppercase">{event.headline}</span>
          <span className="text-xs font-medium opacity-90">{event.subline}</span>
        </div>
      </div>
    </div>
  );
}
