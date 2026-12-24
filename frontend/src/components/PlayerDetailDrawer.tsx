import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { ScorecardBatterRow, ScorecardBowlerRow } from '@krikbuzz/shared';

export type SelectedPlayerDetail =
  | {
      kind: 'batter';
      player: ScorecardBatterRow;
      teamName: string;
      teamTotalRuns: number;
    }
  | {
      kind: 'bowler';
      player: ScorecardBowlerRow;
      teamName: string;
      teamWickets: number;
    };

interface PlayerDetailDrawerProps {
  detail: SelectedPlayerDetail | null;
  onClose: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

/**
 * Accessible slide-over drawer (bottom sheet on mobile) displaying strictly
 * authoritative match figures for a clicked batter or bowler.
 */
export function PlayerDetailDrawer({ detail, onClose }: PlayerDetailDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!detail) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    requestAnimationFrame(() => closeBtnRef.current?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus();
    };
  }, [detail, onClose]);

  if (!detail) return null;

  const isBatter = detail.kind === 'batter';
  const name = detail.player.name;
  const runContributionPct =
    isBatter && detail.teamTotalRuns > 0
      ? Math.round((detail.player.runs / detail.teamTotalRuns) * 100)
      : 0;
  const wicketSharePct =
    !isBatter && detail.teamWickets > 0
      ? Math.round((detail.player.wickets / detail.teamWickets) * 100)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-black/55 backdrop-blur-xs sm:items-stretch"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${name} match figures`}
        className="kb-animate-popover flex max-h-[85vh] w-full flex-col rounded-t-[24px] border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6 shadow-[var(--kb-shadow-lg)] sm:h-full sm:max-h-none sm:max-w-sm sm:rounded-t-none sm:rounded-l-[24px]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--kb-border)] pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className={`${isBatter ? 'kb-face-blue' : 'kb-face-mint'} flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-bold`}
            >
              {getInitials(name)}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[19px] font-bold tracking-[-0.03em] text-[var(--kb-text)]">
                {name}
              </h2>
              <p className="text-xs text-[var(--kb-text-muted)]">
                {detail.teamName} · {isBatter ? 'Batting' : 'Bowling'}
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close player details"
            className="kb-press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)] hover:bg-[var(--kb-danger-soft)] hover:text-[var(--kb-danger)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="kb-scroll mt-5 flex-1 overflow-y-auto overscroll-contain">
          {isBatter ? (
            <div className="flex flex-col gap-5">
              <div className="kb-hero-surface p-5">
                <p className="text-[11px] font-bold tracking-wider text-[var(--kb-hero-muted)] uppercase">
                  Runs scored
                </p>
                <p className="kb-num mt-1 text-5xl font-bold tracking-[-0.05em] text-white">
                  {detail.player.runs}
                  <span className="ml-2 text-lg font-medium text-[var(--kb-lime)]">
                    ({detail.player.ballsFaced} balls)
                  </span>
                </p>
                <p className="mt-2 text-xs text-[var(--kb-hero-muted)]">
                  {detail.player.status === 'batting'
                    ? 'Not out · currently batting'
                    : detail.player.dismissalText}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-2xl bg-[var(--kb-surface-elevated)] p-3.5">
                  <dt className="text-xs text-[var(--kb-text-muted)]">Strike rate</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-text)]">
                    {detail.player.strikeRate.toFixed(1)}
                  </dd>
                </div>
                <div className="rounded-2xl bg-[var(--kb-surface-elevated)] p-3.5">
                  <dt className="text-xs text-[var(--kb-text-muted)]">Team share</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-accent-text)]">
                    {runContributionPct}%
                  </dd>
                </div>
                <div className="rounded-2xl bg-[var(--kb-four-soft)] p-3.5">
                  <dt className="text-xs text-[var(--kb-four-text)]">Fours</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-four-text)]">
                    {detail.player.fours}
                  </dd>
                </div>
                <div className="rounded-2xl bg-[var(--kb-six-soft)] p-3.5">
                  <dt className="text-xs text-[var(--kb-six-text)]">Sixes</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-six-text)]">
                    {detail.player.sixes}
                  </dd>
                </div>
              </dl>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--kb-text-muted)]">
                  <span>Contribution to team total</span>
                  <span className="kb-num font-bold text-[var(--kb-text)]">
                    {detail.player.runs} / {detail.teamTotalRuns}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--kb-surface-elevated)]">
                  <div
                    className="kb-bar-fill h-full rounded-full bg-[var(--kb-accent)]"
                    style={{
                      transform: `scaleX(${Math.max(0, Math.min(1, runContributionPct / 100))})`,
                    }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <div className="kb-hero-surface p-5">
                <p className="text-[11px] font-bold tracking-wider text-[var(--kb-hero-muted)] uppercase">
                  Bowling figures
                </p>
                <p className="kb-num mt-1 text-5xl font-bold tracking-[-0.05em] text-white">
                  {detail.player.wickets}–{detail.player.runsConceded}
                  <span className="ml-2 text-lg font-medium text-[var(--kb-lime)]">
                    ({detail.player.overs} ov)
                  </span>
                </p>
                <p className="mt-2 text-xs text-[var(--kb-hero-muted)]">
                  Economy {detail.player.economy.toFixed(2)} · {detail.player.maidens} maiden
                  {detail.player.maidens === 1 ? '' : 's'}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-2xl bg-[var(--kb-surface-elevated)] p-3.5">
                  <dt className="text-xs text-[var(--kb-text-muted)]">Economy</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-text)]">
                    {detail.player.economy.toFixed(2)}
                  </dd>
                </div>
                <div className="rounded-2xl bg-[var(--kb-wicket-soft)] p-3.5">
                  <dt className="text-xs text-[var(--kb-wicket-text)]">Wicket share</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-wicket-text)]">
                    {wicketSharePct}%
                  </dd>
                </div>
                <div className="rounded-2xl bg-[var(--kb-surface-elevated)] p-3.5">
                  <dt className="text-xs text-[var(--kb-text-muted)]">Wides</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-text)]">
                    {detail.player.wides}
                  </dd>
                </div>
                <div className="rounded-2xl bg-[var(--kb-surface-elevated)] p-3.5">
                  <dt className="text-xs text-[var(--kb-text-muted)]">No-balls</dt>
                  <dd className="kb-num mt-0.5 text-xl font-bold text-[var(--kb-text)]">
                    {detail.player.noBalls}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          <p className="mt-6 text-[11px] leading-relaxed text-[var(--kb-text-muted)]">
            Only authoritative figures recorded in the current match cycle are shown. Historical
            career records and player biographies are not stored.
          </p>
        </div>
      </div>
    </div>
  );
}
