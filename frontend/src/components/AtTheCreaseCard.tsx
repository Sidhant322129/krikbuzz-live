import { memo, type ReactNode } from 'react';
import type {
  ScorecardBatterRow,
  ScorecardBowlerRow,
  ScorecardPartnership,
} from '@krikbuzz/shared';

interface AtTheCreaseCardProps {
  battingTeamName?: string;
  currentBatters: ScorecardBatterRow[];
  currentBowler: ScorecardBowlerRow | null;
  currentPartnership: ScorecardPartnership | null;
  /** Authoritative striker ID; never infer striker from array index. */
  strikerId?: string | null;
  /** True while stream leads REST snapshot and active crease figures are syncing. */
  creaseUpdating?: boolean;
  isLive?: boolean;
  layout?: 'vertical' | 'horizontal';
  headerAction?: ReactNode;
}

const FACE_TONES = ['kb-face-blue', 'kb-face-peach', 'kb-face-coral', 'kb-face-mint'] as const;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function cleanTeamLabel(name: string): string {
  return name.replace(/\s*\(Simulated[^)]*\)\s*/i, '').trim();
}

export const AtTheCreaseCard = memo(function AtTheCreaseCard({
  battingTeamName,
  currentBatters,
  currentBowler,
  currentPartnership,
  strikerId = null,
  creaseUpdating = false,
  isLive = true,
  layout = 'vertical',
  headerAction,
}: AtTheCreaseCardProps) {
  const teamLabel = battingTeamName ? cleanTeamLabel(battingTeamName) : null;
  const isHorizontal = layout === 'horizontal';
  const showBowlerPending = isLive && currentBowler === null && currentBatters.length > 0;

  return (
    <article
      id="section-players"
      aria-labelledby="players-heading"
      className="kb-card kb-card-pad flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2
            id="players-heading"
            className="text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
          >
            At the crease
          </h2>
          {teamLabel && (
            <span className="max-w-[180px] truncate rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-text-secondary)]">
              {teamLabel}
            </span>
          )}
          {isHorizontal && currentPartnership && (
            <span className="kb-num rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-accent-text)]">
              P&apos;ship {currentPartnership.runs} ({currentPartnership.balls})
            </span>
          )}
        </div>
        {headerAction}
      </div>

      {currentBatters.length === 0 && !currentBowler ? (
        <p className="py-3 text-xs text-[var(--kb-text-muted)]">
          {creaseUpdating
            ? 'Updating crease — syncing latest batters, bowler & partnership…'
            : 'Batter and bowler figures appear once the first ball is bowled.'}
        </p>
      ) : isHorizontal ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {currentBatters.map((bat, idx) => (
            <div
              key={bat.playerId}
              className="flex min-w-0 items-center justify-between gap-2.5 rounded-[14px] bg-[var(--kb-surface-elevated)] px-3 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`${FACE_TONES[idx % 2]} flex size-9 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tracking-[-0.04em]`}
                >
                  {getInitials(bat.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-bold text-[var(--kb-text)]">
                    {bat.name}
                    {strikerId && bat.playerId === strikerId && (
                      <span className="ml-1 text-[var(--kb-accent-text)]" aria-label="striker">
                        *
                      </span>
                    )}
                  </p>
                  <p className="kb-num text-[11px] text-[var(--kb-text-muted)]">
                    SR {bat.strikeRate.toFixed(1)} · {bat.fours}×4 {bat.sixes}×6
                  </p>
                </div>
              </div>
              <b className="kb-num shrink-0 text-right text-[15px] leading-tight font-bold text-[var(--kb-text)]">
                {bat.runs}
                <small className="block text-[11px] font-normal text-[var(--kb-text-muted)]">
                  ({bat.ballsFaced}b)
                </small>
              </b>
            </div>
          ))}

          {currentBowler ? (
            <div className="flex min-w-0 items-center justify-between gap-2.5 rounded-[14px] bg-[var(--kb-surface-elevated)] px-3 py-2.5 sm:col-span-2 xl:col-span-1">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="kb-face-mint flex size-9 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tracking-[-0.04em]"
                >
                  {getInitials(currentBowler.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-bold text-[var(--kb-text)]">
                    {currentBowler.name}
                  </p>
                  <p className="kb-num text-[11px] text-[var(--kb-text-muted)]">
                    Bowler · Econ {currentBowler.economy.toFixed(1)}
                  </p>
                </div>
              </div>
              <b className="kb-num shrink-0 text-right text-[15px] leading-tight font-bold text-[var(--kb-text)]">
                {currentBowler.wickets}–{currentBowler.runsConceded}
                <small className="block text-[11px] font-normal text-[var(--kb-text-muted)]">
                  ({currentBowler.overs} ov)
                </small>
              </b>
            </div>
          ) : showBowlerPending ? (
            <div className="flex min-w-0 items-center justify-between gap-2.5 rounded-[14px] bg-[var(--kb-surface-elevated)] px-3 py-2.5 sm:col-span-2 xl:col-span-1">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-[var(--kb-text-secondary)]">
                  Between overs
                </p>
                <p className="text-[11px] text-[var(--kb-text-muted)]">
                  Next bowler not yet confirmed
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {currentBatters.map((bat, idx) => (
              <div key={bat.playerId} className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`${FACE_TONES[idx % 2]} flex size-9 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tracking-[-0.04em]`}
                  >
                    {getInitials(bat.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold text-[var(--kb-text)]">
                      {bat.name}
                      {strikerId && bat.playerId === strikerId && (
                        <span className="ml-1 text-[var(--kb-accent-text)]" aria-label="striker">
                          *
                        </span>
                      )}
                    </p>
                    <p className="kb-num text-[11px] text-[var(--kb-text-muted)]">
                      SR {bat.strikeRate.toFixed(1)}
                    </p>
                  </div>
                </div>
                <b className="kb-num shrink-0 text-[15px] font-bold text-[var(--kb-text)]">
                  {bat.runs}{' '}
                  <small className="text-[12.5px] font-normal text-[var(--kb-text-muted)]">
                    ({bat.ballsFaced})
                  </small>
                </b>
              </div>
            ))}
          </div>

          {currentBowler ? (
            <div className="flex items-center justify-between gap-2.5 border-t border-[var(--kb-border)] pt-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="kb-face-mint flex size-9 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tracking-[-0.04em]"
                >
                  {getInitials(currentBowler.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-bold text-[var(--kb-text)]">
                    {currentBowler.name}
                  </p>
                  <p className="text-[11.5px] text-[var(--kb-text-muted)]">
                    Bowler · Econ {currentBowler.economy.toFixed(1)}
                  </p>
                </div>
              </div>
              <b className="kb-num shrink-0 text-[15px] font-bold text-[var(--kb-text)]">
                {currentBowler.wickets}–{currentBowler.runsConceded}{' '}
                <small className="text-[12.5px] font-normal text-[var(--kb-text-muted)]">
                  ({currentBowler.overs})
                </small>
              </b>
            </div>
          ) : showBowlerPending ? (
            <div className="border-t border-[var(--kb-border)] pt-3 text-[12px] text-[var(--kb-text-muted)]">
              Between overs — next bowler not yet confirmed
            </div>
          ) : null}

          {currentPartnership && (
            <div className="flex items-center justify-between gap-2 rounded-[12px] bg-[var(--kb-surface-elevated)] px-3 py-2 text-[12px]">
              <span className="text-[var(--kb-text-muted)]">Partnership</span>
              <b className="kb-num text-[13px] font-bold text-[var(--kb-text)]">
                {currentPartnership.runs} runs · {currentPartnership.balls} balls
              </b>
            </div>
          )}
        </>
      )}
    </article>
  );
});
