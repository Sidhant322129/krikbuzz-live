import { Link } from 'react-router-dom';
import { ArrowRight, Target } from 'lucide-react';
import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { FanChatPanel } from '../components/FanChatPanel';
import { DashboardSplitGrid, PageHeader } from '../components/layout/DashboardPrimitives';
import { getDeliveryChipMeta } from '../lib/delivery';

/**
 * Dedicated Fan Chat Page (`/matches/:matchId/chat`).
 * Main: Live moderated discussion with content-hugging bubbles & preserved drafts.
 * Sidebar: Compact live score, last 6 balls, partnership & predict CTA.
 */
export function ChatPage() {
  const ctx = useMatchSession();
  if (!ctx.snapshot) return null;

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Fan chat"
        subtitle="AI-moderated live crowd discussion · Unsent drafts persist while browsing pages"
      />

      <DashboardSplitGrid
        ratio="main-sidebar"
        main={
          <FanChatPanel
            matchId={ctx.matchId}
            connectionStatus={ctx.stream.status}
            reconnectCount={ctx.stream.reconnectCount}
            lastChatMessage={ctx.stream.lastChatMessage}
            latestBall={ctx.stream.latestBall}
            fullPage
            externalDraft={ctx.chatDraft}
            onDraftChange={ctx.setChatDraft}
          />
        }
        rail={
          <aside
            aria-label="Live match context"
            className="flex flex-col gap-4 lg:sticky lg:top-[84px]"
          >
            <section className="kb-hero-surface kb-card-pad">
              <p className="text-[11px] font-bold tracking-wider text-[var(--kb-lime)] uppercase">
                {ctx.badge.label} · {ctx.homeCode} vs {ctx.awayCode}
              </p>
              <p className="kb-num mt-1.5 text-4xl font-bold tracking-[-0.05em] text-white">
                {ctx.totalRuns}
                <span className="text-[var(--kb-lime)]">/{ctx.wickets}</span>
                <span className="ml-2.5 text-sm font-medium tracking-normal text-[var(--kb-hero-muted)]">
                  ({ctx.overs} ov)
                </span>
              </p>
              <p className="kb-num mt-1 text-xs text-[var(--kb-hero-muted)]">
                RR {ctx.runRate.toFixed(2)}
                {ctx.runsNeeded !== null ? ` · Need ${ctx.runsNeeded}` : ''}
              </p>
              <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-white/15 pt-3">
                {ctx.recentBalls.slice(0, 6).map((b) => {
                  const chip = getDeliveryChipMeta(b);
                  return (
                    <span
                      key={b.seq}
                      title={chip.label}
                      className={`kb-num inline-flex h-8 min-w-8 items-center justify-center px-1.5 text-xs font-bold ${chip.className}`}
                    >
                      {chip.text}
                    </span>
                  );
                })}
              </div>
            </section>

            {ctx.currentPartnership && (
              <section className="kb-card kb-card-pad">
                <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                  Current partnership
                </p>
                <p className="kb-num mt-1 text-2xl font-bold text-[var(--kb-text)]">
                  {ctx.currentPartnership.runs}{' '}
                  <span className="text-sm font-normal text-[var(--kb-text-muted)]">
                    runs ({ctx.currentPartnership.balls} balls)
                  </span>
                </p>
                <p className="mt-1 text-xs text-[var(--kb-text-secondary)]">
                  {ctx.currentPartnership.batter1Name} &amp; {ctx.currentPartnership.batter2Name}
                </p>
              </section>
            )}

            <Link
              to={`/matches/${encodeURIComponent(ctx.matchId)}/predictions`}
              className="kb-card kb-press flex items-center justify-between px-4 py-3.5 text-sm font-bold text-[var(--kb-text)] hover:bg-[var(--kb-accent-soft)] hover:text-[var(--kb-accent-text)]"
            >
              <span className="flex items-center gap-2">
                <Target className="size-4 text-[var(--kb-accent-text)]" aria-hidden="true" />
                Predict next over
              </span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </aside>
        }
      />
    </div>
  );
}
