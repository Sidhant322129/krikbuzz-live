import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { AskTheMatchPanel } from '../components/AskTheMatchPanel';
import { AtTheCreaseCard } from '../components/AtTheCreaseCard';
import { InningsSummaryCard } from '../components/InningsSummaryCard';
import { DashboardSplitGrid, PageHeader } from '../components/layout/DashboardPrimitives';

/**
 * Dedicated Ask the Match AI Page (`/matches/:matchId/ask`).
 * Main: Categorized English & Hinglish Q&A assistant with persistent history & draft.
 * Sidebar: Live score, batters/bowler, and available innings summaries.
 */
export function AskPage() {
  const ctx = useMatchSession();
  if (!ctx.snapshot) return null;

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Ask the Match"
        subtitle="Grounded cricket intelligence in English & Hinglish backed strictly by live match data"
      />

      <DashboardSplitGrid
        ratio="main-sidebar"
        main={
          <AskTheMatchPanel
            matchId={ctx.matchId}
            fullPage
            externalDraft={ctx.askDraft}
            onDraftChange={ctx.setAskDraft}
            externalHistory={ctx.askHistory}
            onHistoryChange={ctx.setAskHistory}
          />
        }
        rail={
          <aside
            aria-label="Current match context"
            className="flex flex-col gap-4 lg:sticky lg:top-[84px]"
          >
            <section className="kb-hero-surface kb-card-pad">
              <p className="text-[11px] font-bold tracking-wider text-[var(--kb-lime)] uppercase">
                Live context · I{ctx.inningsNumber}
              </p>
              <p className="kb-num mt-1.5 text-4xl font-bold tracking-[-0.05em] text-white">
                {ctx.totalRuns}
                <span className="text-[var(--kb-lime)]">/{ctx.wickets}</span>
                <span className="ml-2.5 text-sm font-medium tracking-normal text-[var(--kb-hero-muted)]">
                  ({ctx.overs} ov)
                </span>
              </p>
              <p className="kb-num mt-1 text-xs text-[var(--kb-hero-muted)]">
                CRR {ctx.runRate.toFixed(2)}
                {ctx.targetRuns !== null ? ` · Target ${ctx.targetRuns}` : ''}
              </p>
            </section>

            <AtTheCreaseCard
              battingTeamName={ctx.activeInningsData?.battingTeam.name}
              currentBatters={ctx.currentBatters}
              currentBowler={ctx.currentBowler}
              currentPartnership={ctx.currentPartnership}
              strikerId={ctx.strikerId}
              creaseUpdating={ctx.creaseUpdating}
              isLive={ctx.activeInningsData?.status === 'live'}
            />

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
