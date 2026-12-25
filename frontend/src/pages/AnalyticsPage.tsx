import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { MatchAnalyticsPanel } from '../components/MatchAnalyticsPanel';
import { ExpandableModal, ExpandTriggerButton } from '../components/ExpandablePanel';
import { DashboardSplitGrid, PageHeader, StatTile } from '../components/layout/DashboardPrimitives';

/**
 * Dedicated Match Analytics Page (`/matches/:matchId/analytics`).
 * Primary: Full interactive chart suite with real data-range zoom & replay controls.
 * Sidebar: Sticky derived insights (highest over, phases, last 5 overs, partnerships).
 */
export function AnalyticsPage() {
  const ctx = useMatchSession();
  const [expanded, setExpanded] = useState(false);

  if (!ctx.snapshot) return null;

  const activeInn = ctx.activeInningsData;
  const summaries = activeInn?.overSummaries ?? [];
  const highestOver =
    summaries.length > 0 ? ([...summaries].sort((a, b) => b.runs - a.runs)[0] ?? null) : null;
  const last5Runs = summaries.slice(-5).reduce((sum, s) => sum + s.runs, 0);
  const totalBoundaries = summaries.reduce((sum, s) => sum + (s.boundaries ?? 0), 0);
  const totalExtras = activeInn?.extras.total ?? 0;
  const largestPartnership =
    activeInn && activeInn.partnerships.length > 0
      ? ([...activeInn.partnerships].sort((a, b) => b.runs - a.runs)[0] ?? null)
      : null;

  const phaseWickets = (start: number, end: number) =>
    summaries
      .filter((s) => s.overNumber >= start && s.overNumber <= end)
      .reduce((sum, s) => sum + s.wickets, 0);

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Match analytics"
        subtitle={`${ctx.cleanTitle} · Zoom over ranges, switch charts, or replay over-by-over`}
        action={
          <ExpandTriggerButton label="Expand analytics chart" onClick={() => setExpanded(true)} />
        }
      />

      <DashboardSplitGrid
        ratio="main-sidebar"
        main={
          <>
            <MatchAnalyticsPanel
              innings={ctx.snapshot.innings ?? []}
              currentInningsNumber={ctx.inningsNumber}
            />

            {ctx.snapshot.turningPoints && ctx.snapshot.turningPoints.length > 0 && (
              <section aria-labelledby="turning-points-heading" className="kb-card kb-card-pad">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2
                    id="turning-points-heading"
                    className="text-[18px] font-bold tracking-[-0.03em] text-[var(--kb-text)]"
                  >
                    Verified turning points
                  </h2>
                  <span className="text-[11px] font-semibold text-[var(--kb-text-muted)]">
                    Click to open in Match Time Machine
                  </span>
                </div>
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {ctx.snapshot.turningPoints.map((tp) => (
                    <li
                      key={tp.id}
                      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)]/65 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="rounded-md bg-[var(--kb-accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--kb-accent-text)] uppercase">
                          I{tp.inningsNumber} · {tp.overLabel}
                        </span>
                        <Link
                          to={`/matches/${encodeURIComponent(ctx.matchId)}/commentary?seq=${tp.primarySeq}`}
                          className="kb-num inline-flex items-center gap-1 rounded-full bg-[var(--kb-surface)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-blue)] hover:underline"
                        >
                          <Clock className="size-3" aria-hidden="true" />#{tp.primarySeq}
                        </Link>
                      </div>
                      <p className="mt-2 text-sm font-bold text-[var(--kb-text)]">{tp.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--kb-text-secondary)]">
                        {tp.summary}
                      </p>
                      <p className="mt-1.5 text-[10.5px] text-[var(--kb-text-muted)]">
                        Rule: {tp.ruleExplanation}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {activeInn && activeInn.partnerships.length > 0 && (
              <section className="kb-card kb-card-pad">
                <h2 className="mb-3 text-[18px] font-bold tracking-[-0.03em] text-[var(--kb-text)]">
                  Partnerships breakdown
                </h2>
                <div className="flex flex-col gap-3">
                  {activeInn.partnerships.map((p) => {
                    const maxRuns = Math.max(1, ...activeInn.partnerships.map((x) => x.runs));
                    const pct = Math.max(8, Math.round((p.runs / maxRuns) * 100));
                    return (
                      <div key={`ap-${p.wicketNumber}`}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="truncate font-semibold text-[var(--kb-text)]">
                            {p.wicketNumber}. {p.batter1Name} &amp; {p.batter2Name}
                            {p.isCurrent && (
                              <span className="ml-1.5 rounded bg-[var(--kb-accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--kb-accent-text)] uppercase">
                                Current
                              </span>
                            )}
                          </span>
                          <span className="kb-num font-bold text-[var(--kb-text)]">
                            {p.runs} ({p.balls})
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-[var(--kb-surface-elevated)]">
                          <div
                            className={`kb-bar-fill h-full rounded-full ${
                              p.isCurrent ? 'bg-[var(--kb-accent)]' : 'bg-[var(--kb-four)]'
                            }`}
                            style={{ transform: `scaleX(${pct / 100})` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        }
        rail={
          <aside
            aria-label="Derived match insights"
            className="flex flex-col gap-4 lg:sticky lg:top-[84px]"
          >
            <section className="kb-card kb-card-pad">
              <h2 className="mb-2.5 text-[16px] font-bold text-[var(--kb-text)]">Key insights</h2>
              <dl className="grid grid-cols-2 gap-2.5">
                <StatTile label="Scoring rate" value={ctx.runRate.toFixed(2)} />
                <StatTile label="Last 5 overs" value={last5Runs} tone="orange" />
                <StatTile label="Boundaries" value={totalBoundaries} tone="four" />
                <StatTile label="Extras" value={totalExtras} />
              </dl>
            </section>

            {highestOver && (
              <section className="kb-card kb-card-pad">
                <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                  Highest scoring over
                </p>
                <p className="kb-num mt-1 text-2xl font-bold text-[var(--kb-text)]">
                  Over {highestOver.overNumber + 1} ·{' '}
                  <span className="text-[var(--kb-accent-text)]">{highestOver.runs} runs</span>
                </p>
                <p className="kb-num mt-1 text-xs text-[var(--kb-text-muted)]">
                  {highestOver.wickets} wicket{highestOver.wickets === 1 ? '' : 's'} ·{' '}
                  {highestOver.boundaries ?? 0} boundar
                  {(highestOver.boundaries ?? 0) === 1 ? 'y' : 'ies'}
                </p>
              </section>
            )}

            <section className="kb-card kb-card-pad">
              <p className="mb-2.5 text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                Wickets by phase
              </p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <StatTile label="PP" value={phaseWickets(0, 5)} tone="wicket" />
                <StatTile label="Mid" value={phaseWickets(6, 14)} tone="wicket" />
                <StatTile label="Death" value={phaseWickets(15, 19)} tone="wicket" />
              </dl>
            </section>

            {largestPartnership && (
              <section className="kb-card kb-card-pad">
                <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                  Largest partnership
                </p>
                <p className="kb-num mt-1 text-2xl font-bold text-[var(--kb-text)]">
                  {largestPartnership.runs}{' '}
                  <span className="text-sm font-normal text-[var(--kb-text-muted)]">
                    ({largestPartnership.balls} balls)
                  </span>
                </p>
                <p className="mt-1 text-xs text-[var(--kb-text-secondary)]">
                  {largestPartnership.batter1Name} &amp; {largestPartnership.batter2Name}
                </p>
              </section>
            )}
          </aside>
        }
      />

      <ExpandableModal
        open={expanded}
        title="Match analytics — expanded view"
        subtitle={ctx.cleanTitle}
        onClose={() => setExpanded(false)}
      >
        <MatchAnalyticsPanel
          innings={ctx.snapshot.innings ?? []}
          currentInningsNumber={ctx.inningsNumber}
        />
      </ExpandableModal>
    </div>
  );
}
