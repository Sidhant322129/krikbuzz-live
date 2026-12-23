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
}

const FACE_TONES = ['kb-face-blue', 'kb-face-peach', 'kb-face-coral', 'kb-face-mint'] as const;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function AtTheCreaseCard({
  battingTeamName,
  currentBatters,
  currentBowler,
  currentPartnership,
}: AtTheCreaseCardProps) {
  return (
    <article
      id="section-players"
      aria-labelledby="players-heading"
      className="kb-card kb-animate-enter flex flex-col gap-3.5 p-6"
      style={{ animationDelay: '90ms' }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="players-heading"
          className="text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)]"
        >
          At the crease
        </h2>
        {battingTeamName && (
          <span className="max-w-[130px] truncate rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-secondary)]">
            {battingTeamName}
          </span>
        )}
      </div>

      {currentBatters.length === 0 && !currentBowler ? (
        <p className="my-auto py-4 text-xs text-[var(--kb-text-muted)]">
          Batter and bowler figures appear once the first ball is bowled.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {currentBatters.map((bat, idx) => (
              <div key={bat.playerId} className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`${FACE_TONES[idx % 2]} flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold tracking-[-0.04em]`}
                  >
                    {getInitials(bat.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold text-[var(--kb-text)]">
                      {bat.name}
                      {idx === 0 && (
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
                  <small className="text-[13px] font-normal text-[var(--kb-text-muted)]">
                    ({bat.ballsFaced})
                  </small>
                </b>
              </div>
            ))}
          </div>

          {currentBowler && (
            <div className="flex items-center justify-between gap-2.5 border-t border-[var(--kb-border)] pt-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="kb-face-mint flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold tracking-[-0.04em]"
                >
                  {getInitials(currentBowler.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-bold text-[var(--kb-text)]">
                    {currentBowler.name}
                  </p>
                  <p className="text-[12px] text-[var(--kb-text-muted)]">
                    Bowler · Econ {currentBowler.economy.toFixed(1)}
                  </p>
                </div>
              </div>
              <b className="kb-num shrink-0 text-[15px] font-bold text-[var(--kb-text)]">
                {currentBowler.wickets}–{currentBowler.runsConceded}{' '}
                <small className="text-[13px] font-normal text-[var(--kb-text-muted)]">
                  ({currentBowler.overs})
                </small>
              </b>
            </div>
          )}

          {currentPartnership && (
            <div className="mt-auto flex items-center justify-between gap-2 rounded-[12px] bg-[var(--kb-surface-elevated)] px-3 py-2.5 text-[12px]">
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
}
