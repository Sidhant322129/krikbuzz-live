import { Link } from 'react-router-dom';
import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { LeaderboardCard } from '../components/LeaderboardCard';
import { StreakCard } from '../components/StreakCard';
import {
  CardHeaderAction,
  DashboardSplitGrid,
  PageHeader,
  SectionHeader,
} from '../components/layout/DashboardPrimitives';

/**
 * Dedicated Live Leaderboard Page (`/matches/:matchId/leaderboard`).
 * Primary: Complete Top-3 Podium and ranked standings.
 * Sidebar: Personal streak (auth) and scoring rules with integrated Predict link.
 */
export function LeaderboardPage() {
  const ctx = useMatchSession();
  if (!ctx.snapshot) return null;

  const predictUrl = `/matches/${encodeURIComponent(ctx.matchId)}/predictions`;

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Live leaderboard"
        subtitle="Server-verified prediction rankings for the active match cycle"
      />

      <DashboardSplitGrid
        ratio="main-sidebar"
        main={
          <LeaderboardCard
            matchId={ctx.matchId}
            reconnectCount={ctx.stream.reconnectCount}
            lastLeaderboardUpdate={ctx.stream.lastLeaderboardUpdate}
            maxRows={50}
            emptyAction={
              <Link
                to={predictUrl}
                className="kb-press inline-flex h-9 items-center justify-center rounded-full bg-[var(--kb-accent)] px-4 text-xs font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)]"
              >
                Predict next over
              </Link>
            }
          />
        }
        rail={
          <aside aria-label="Personal stats and scoring" className="flex flex-col gap-4">
            {ctx.userPredictionStats && <StreakCard stats={ctx.userPredictionStats} />}

            <section className="kb-card kb-card-pad">
              <SectionHeader
                title="How scoring works"
                className="mb-3"
                action={<CardHeaderAction to={predictUrl} label="Predict" />}
              />
              <dl className="flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between rounded-xl bg-[var(--kb-accent-soft)] px-3 py-2">
                  <dt className="text-[var(--kb-text-secondary)]">Exact bucket</dt>
                  <dd className="kb-num font-bold text-[var(--kb-accent-text)]">+10 pts</dd>
                </div>
                <div className="flex items-center justify-between rounded-xl bg-[var(--kb-orange-soft)] px-3 py-2">
                  <dt className="text-[var(--kb-text-secondary)]">Adjacent bucket</dt>
                  <dd className="kb-num font-bold text-[var(--kb-warning)]">+3 pts</dd>
                </div>
                <div className="flex items-center justify-between rounded-xl bg-[var(--kb-surface-elevated)] px-3 py-2">
                  <dt className="text-[var(--kb-text-secondary)]">Miss</dt>
                  <dd className="kb-num font-bold text-[var(--kb-text-muted)]">0 pts</dd>
                </div>
              </dl>
              <p className="mt-3 text-[11px] text-[var(--kb-text-muted)]">
                Standings reset cleanly at each new demo match cycle and never expose emails or
                private account fields.
              </p>
            </section>
          </aside>
        }
      />
    </div>
  );
}
