import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { PredictionPanel } from '../components/PredictionPanel';
import { StreakCard } from '../components/StreakCard';
import {
  CardHeaderAction,
  DashboardSplitGrid,
  PageHeader,
  SectionHeader,
  StatTile,
} from '../components/layout/DashboardPrimitives';

/**
 * Dedicated Over Predictions Page (`/matches/:matchId/predictions`).
 * Primary: Prediction ticket, locking feedback, settlement, history.
 * Sidebar: Streak card (auth), personal accuracy summary, scoring rules with integrated Rankings link.
 */
export function PredictionsPage() {
  const ctx = useMatchSession();
  if (!ctx.snapshot) return null;

  const stats = ctx.userPredictionStats;

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Over predictions"
        subtitle="Predict runs for the upcoming over before the first delivery is bowled"
      />

      <DashboardSplitGrid
        ratio="7-5"
        main={
          <PredictionPanel
            matchId={ctx.matchId}
            reconnectCount={ctx.stream.reconnectCount}
            lastPredictionLocked={ctx.stream.lastPredictionLocked}
            lastOverSettled={ctx.stream.lastOverSettled}
            onStatsChange={ctx.setUserPredictionStats}
          />
        }
        rail={
          <aside aria-label="Prediction stats and rules" className="flex flex-col gap-4">
            {stats && <StreakCard stats={stats} />}

            {stats && (
              <section className="kb-card kb-card-pad">
                <h2 className="mb-2.5 text-[16px] font-bold text-[var(--kb-text)]">
                  Your performance
                </h2>
                <dl className="grid grid-cols-2 gap-2.5">
                  <StatTile label="Total points" value={stats.totalPoints} tone="accent" />
                  <StatTile label="Accuracy" value={`${stats.accuracyPercentage}%`} />
                  <StatTile label="Exact picks" value={stats.exactPredictions} />
                  <StatTile label="Adjacent" value={stats.adjacentPredictions} />
                </dl>
              </section>
            )}

            <section className="kb-card kb-card-pad">
              <SectionHeader
                title="Scoring rules"
                className="mb-3"
                action={
                  <CardHeaderAction
                    to={`/matches/${encodeURIComponent(ctx.matchId)}/leaderboard`}
                    label="Leaderboard"
                  />
                }
              />
              <ul className="flex flex-col gap-2 text-xs text-[var(--kb-text-secondary)]">
                <li className="flex items-center justify-between rounded-xl bg-[var(--kb-accent-soft)] px-3 py-2">
                  <span>Exact bucket match</span>
                  <strong className="kb-num text-[var(--kb-accent-text)]">+10 pts</strong>
                </li>
                <li className="flex items-center justify-between rounded-xl bg-[var(--kb-orange-soft)] px-3 py-2">
                  <span>Adjacent bucket match</span>
                  <strong className="kb-num text-[var(--kb-warning)]">+3 pts</strong>
                </li>
                <li className="flex items-center justify-between rounded-xl bg-[var(--kb-surface-elevated)] px-3 py-2">
                  <span>Miss</span>
                  <strong className="kb-num text-[var(--kb-text-muted)]">0 pts</strong>
                </li>
              </ul>
              <p className="mt-3 text-[11px] leading-relaxed text-[var(--kb-text-muted)]">
                One prediction per fan per over. Entries lock automatically when the first delivery
                (including a wide or no-ball) is bowled. Community splits appear only after lock.
              </p>
            </section>
          </aside>
        }
      />
    </div>
  );
}
