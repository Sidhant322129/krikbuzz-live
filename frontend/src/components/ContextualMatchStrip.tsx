import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useMatchSession } from '../context/MatchSessionContext';
import { getDeliveryChipMeta } from '../lib/delivery';

/**
 * Lightweight contextual match strip rendered at the top of dedicated
 * sub-pages (Scorecard, Commentary, Analytics, Predictions, Leaderboard, Chat, Ask AI).
 * Never duplicates the full hero scoreboard.
 */
export function ContextualMatchStrip({ showBackToLive = true }: { showBackToLive?: boolean }) {
  const {
    matchId,
    snapshot,
    battingCode,
    totalRuns,
    wickets,
    overs,
    runRate,
    runsNeeded,
    targetRuns,
    remainingLegalBalls,
    badge,
    recentBalls,
  } = useMatchSession();

  if (!snapshot) return null;

  const lastBall = recentBalls[0] ?? null;
  const lastChip = lastBall ? getDeliveryChipMeta(lastBall) : null;

  return (
    <div
      role="region"
      aria-label="Live match status strip"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-[var(--kb-border)] bg-[var(--kb-surface)] px-3.5 py-2 shadow-[var(--kb-shadow-sm)] sm:px-4"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm">
        <span className="rounded-full bg-[var(--kb-text)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-surface)]">
          {battingCode}
        </span>
        <span className="kb-num font-bold text-[var(--kb-text)]">
          {totalRuns}/{wickets}
        </span>
        <span className="kb-num text-xs text-[var(--kb-text-muted)]">({overs} ov)</span>
        <span className="kb-num hidden text-xs text-[var(--kb-text-muted)] sm:inline">
          · RR {runRate.toFixed(2)}
        </span>
        {runsNeeded !== null && targetRuns !== null && (
          <span className="hidden text-xs font-bold text-[var(--kb-four-text)] md:inline">
            · Need {runsNeeded} off {remainingLegalBalls}
          </span>
        )}
        {lastChip && (
          <span className="hidden items-center gap-1.5 text-xs text-[var(--kb-text-muted)] sm:inline-flex">
            <span>Last:</span>
            <span
              className={`kb-num inline-flex h-5 min-w-5 items-center justify-center px-1.5 text-[10px] font-bold ${lastChip.className}`}
            >
              {lastChip.text}
            </span>
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${badge.className}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
          {badge.label}
        </span>
        {showBackToLive && (
          <Link
            to={matchId === 'demo' ? '/' : `/matches/${encodeURIComponent(matchId)}`}
            className="kb-press inline-flex items-center gap-1 rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-secondary)] hover:bg-[var(--kb-accent-soft)] hover:text-[var(--kb-accent-text)]"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
            <span className="hidden sm:inline">Live</span>
          </Link>
        )}
      </div>
    </div>
  );
}
