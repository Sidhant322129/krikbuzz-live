import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { AiCommentaryFeed } from '../components/AiCommentaryFeed';
import { InningsSummaryCard } from '../components/InningsSummaryCard';
import { AtTheCreaseCard } from '../components/AtTheCreaseCard';
import { DashboardSplitGrid, PageHeader } from '../components/layout/DashboardPrimitives';

/**
 * Dedicated Ball-by-Ball Commentary Page (`/matches/:matchId/commentary`).
 * Primary: Full expandable, over-grouped event timeline with persistent filters.
 * Sidebar: Sticky live batters/bowler, last completed over, recent wickets, and summary.
 */
export function CommentaryPage() {
  const ctx = useMatchSession();
  if (!ctx.snapshot) return null;

  const overSummaries = ctx.activeInningsData?.overSummaries ?? [];
  const lastCompletedOver =
    overSummaries.length > 1
      ? (overSummaries[overSummaries.length - 2] ?? null)
      : (overSummaries[0] ?? null);

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Ball-by-ball commentary"
        subtitle={`${ctx.cleanTitle} · Click an over header to collapse or a delivery to inspect details`}
      />

      <DashboardSplitGrid
        ratio="main-sidebar"
        main={
          <AiCommentaryFeed
            matchId={ctx.matchId}
            reconnectCount={ctx.stream.reconnectCount}
            lastCommentaryReady={ctx.stream.lastCommentaryReady}
            latestSeq={ctx.currentSeq}
            currentCycleId={ctx.currentCycleId}
            fullPage
            externalFilter={ctx.commentaryFilter}
            onFilterChange={ctx.setCommentaryFilter}
          />
        }
        rail={
          <aside aria-label="Match context" className="flex flex-col gap-4 lg:sticky lg:top-[84px]">
            <AtTheCreaseCard
              battingTeamName={ctx.activeInningsData?.battingTeam.name}
              currentBatters={ctx.currentBatters}
              currentBowler={ctx.currentBowler}
              currentPartnership={ctx.currentPartnership}
            />

            {lastCompletedOver && (
              <section className="kb-card kb-card-pad">
                <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                  Last completed over
                </p>
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <p className="kb-num text-2xl font-bold text-[var(--kb-text)]">
                    Over {lastCompletedOver.overNumber + 1}
                  </p>
                  <span className="kb-num rounded-full bg-[var(--kb-orange-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--kb-warning)]">
                    {lastCompletedOver.runs} runs · {lastCompletedOver.wickets}w
                  </span>
                </div>
                <p className="kb-num mt-1 text-xs text-[var(--kb-text-muted)]">
                  Score after over: {lastCompletedOver.cumulativeRuns} · RR{' '}
                  {lastCompletedOver.runRate.toFixed(2)}
                </p>
              </section>
            )}

            {ctx.activeInningsData && ctx.activeInningsData.fallOfWickets.length > 0 && (
              <section className="kb-card kb-card-pad">
                <p className="mb-2.5 text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                  Recent wickets
                </p>
                <ul className="flex flex-col gap-2 text-xs">
                  {ctx.activeInningsData.fallOfWickets
                    .slice(-4)
                    .reverse()
                    .map((fow) => (
                      <li
                        key={fow.seq}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[var(--kb-wicket-soft)] px-3 py-2"
                      >
                        <span className="truncate font-semibold text-[var(--kb-text)]">
                          {fow.playerName}
                        </span>
                        <span className="kb-num shrink-0 font-bold text-[var(--kb-wicket-text)]">
                          {fow.wicketNumber}–{fow.score} ({fow.overs})
                        </span>
                      </li>
                    ))}
                </ul>
              </section>
            )}

            <InningsSummaryCard
              matchId={ctx.matchId}
              reconnectCount={ctx.stream.reconnectCount}
              lastSummaryReady={ctx.stream.lastSummaryReady}
              compact
            />
          </aside>
        }
      />
    </div>
  );
}
