import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Award, Info, Shield, X } from 'lucide-react';
import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { ScorecardPanel } from '../components/ScorecardPanel';
import { PlayerDetailDrawer, type SelectedPlayerDetail } from '../components/PlayerDetailDrawer';
import { DashboardSplitGrid, PageHeader, StatTile } from '../components/layout/DashboardPrimitives';

interface ScorecardNavState {
  focusTarget?: string;
  evidenceRef?: string;
  verifiedThroughSeq?: number;
}

/**
 * Dedicated Full Scorecard Page (`/matches/:matchId/scorecard`).
 * Primary: MCC-reconciled batting & bowling tables with clickable players.
 * Sidebar: Sticky partnership, top scorer, best bowler, and phase summary.
 */
export function ScorecardPage() {
  const ctx = useMatchSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [playerDetail, setPlayerDetail] = useState<SelectedPlayerDetail | null>(null);
  const [evidenceNote, setEvidenceNote] = useState<{
    ref?: string;
    verifiedThroughSeq: number;
  } | null>(null);

  const navState = location.state as ScorecardNavState | null;
  const shouldFocusScorecard =
    navState?.focusTarget === 'scorecard' || location.hash === '#section-scorecard';
  const hasSnapshot = Boolean(ctx.snapshot);

  // Move focus to the scorecard heading after lazy route & snapshot mount (respects reduced motion).
  useEffect(() => {
    if (!shouldFocusScorecard || !hasSnapshot) return;

    if (typeof navState?.verifiedThroughSeq === 'number') {
      setEvidenceNote({
        ref: navState.evidenceRef,
        verifiedThroughSeq: navState.verifiedThroughSeq,
      });
    }

    const shouldClearState = navState?.focusTarget === 'scorecard';
    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const sectionEl = document.getElementById('section-scorecard');
      const headingEl = document.getElementById('scorecard-heading');
      const prefersReduced =
        ctx.prefs.motionReduced ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (sectionEl && typeof sectionEl.scrollIntoView === 'function') {
        sectionEl.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'start',
        });
      }
      headingEl?.focus({ preventScroll: true });
      if (shouldClearState) {
        navigate(`${location.pathname}${location.search}${location.hash}`, {
          replace: true,
          state: null,
        });
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [
    shouldFocusScorecard,
    hasSnapshot,
    navState?.focusTarget,
    navState?.evidenceRef,
    navState?.verifiedThroughSeq,
    ctx.prefs.motionReduced,
    location.pathname,
    location.search,
    location.hash,
    navigate,
  ]);

  if (!ctx.snapshot) return null;

  const inningsList = ctx.snapshot.innings ?? [];
  const activeInn =
    inningsList.find((i) => i.inningsNumber === ctx.selectedScorecardInnings) ??
    ctx.activeInningsData ??
    inningsList[0] ??
    null;

  const topBatter = activeInn
    ? ([...activeInn.batting].sort((a, b) => b.runs - a.runs)[0] ?? null)
    : null;
  const bestBowler = activeInn
    ? ([...activeInn.bowling].sort(
        (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
      )[0] ?? null)
    : null;

  const phaseRuns = (start: number, end: number) =>
    (activeInn?.overSummaries ?? [])
      .filter((s) => s.overNumber >= start && s.overNumber <= end)
      .reduce((sum, s) => sum + s.runs, 0);

  return (
    <div>
      <ContextualMatchStrip />

      <PageHeader
        title="Full scorecard"
        subtitle={`${ctx.cleanTitle} · Click any player to inspect match figures`}
      />

      {evidenceNote && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-[var(--kb-blue-soft)] px-4 py-2.5 text-xs text-[var(--kb-text)]"
        >
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-[var(--kb-blue)]" aria-hidden="true" />
            <span>
              Opened from Ask AI evidence
              {evidenceNote.ref ? ` (${evidenceNote.ref})` : ''} · cited snapshot{' '}
              <strong className="kb-num font-mono">#{evidenceNote.verifiedThroughSeq}</strong>
              {ctx.currentSeq > evidenceNote.verifiedThroughSeq && (
                <>
                  . Live scorecard now includes deliveries through{' '}
                  <strong className="kb-num font-mono">#{ctx.currentSeq}</strong>.
                </>
              )}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setEvidenceNote(null)}
            aria-label="Dismiss evidence notice"
            className="rounded-lg p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <DashboardSplitGrid
        ratio="main-sidebar"
        main={
          <ScorecardPanel
            heading="Batting & bowling"
            innings={inningsList}
            homeTeam={ctx.snapshot.homeTeam}
            awayTeam={ctx.snapshot.awayTeam}
            targetRuns={ctx.snapshot.targetRuns}
            requiredRunRate={ctx.snapshot.requiredRunRate}
            result={ctx.snapshot.result}
            currentInningsNumber={ctx.inningsNumber}
            selectedInningsNumber={ctx.selectedScorecardInnings}
            onSelectInningsNumber={ctx.setSelectedScorecardInnings}
            onSelectBatter={(player, inn) =>
              setPlayerDetail({
                kind: 'batter',
                player,
                teamName: inn.battingTeam.name,
                teamTotalRuns: inn.totalRuns,
              })
            }
            onSelectBowler={(player, inn) =>
              setPlayerDetail({
                kind: 'bowler',
                player,
                teamName: inn.bowlingTeam.name,
                teamWickets: inn.wickets,
              })
            }
          />
        }
        rail={
          <aside
            aria-label="Scorecard summary"
            className="flex flex-col gap-4 lg:sticky lg:top-[84px]"
          >
            {activeInn && (
              <>
                {(() => {
                  const activePartnership =
                    activeInn.status === 'live'
                      ? (activeInn.partnerships.find((p) => p.isCurrent) ?? null)
                      : null;
                  if (!activePartnership) return null;
                  return (
                    <section className="kb-card kb-card-pad">
                      <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                        Current partnership
                      </p>
                      <p className="kb-num mt-1.5 text-3xl font-bold tracking-[-0.04em] text-[var(--kb-text)]">
                        {activePartnership.runs}{' '}
                        <span className="text-sm font-normal text-[var(--kb-text-muted)]">
                          ({activePartnership.balls} balls)
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-[var(--kb-text-secondary)]">
                        {activePartnership.batter1Name} &amp; {activePartnership.batter2Name}
                      </p>
                    </section>
                  );
                })()}

                {topBatter && (
                  <button
                    type="button"
                    onClick={() =>
                      setPlayerDetail({
                        kind: 'batter',
                        player: topBatter,
                        teamName: activeInn.battingTeam.name,
                        teamTotalRuns: activeInn.totalRuns,
                      })
                    }
                    className="kb-card kb-press kb-card-pad flex w-full items-center justify-between gap-3 text-left hover:bg-[var(--kb-surface-elevated)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--kb-four-soft)] text-[var(--kb-four-text)]">
                        <Award className="size-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                          Top scorer
                        </p>
                        <p className="truncate text-sm font-bold text-[var(--kb-text)]">
                          {topBatter.name}
                        </p>
                      </div>
                    </div>
                    <div className="kb-num shrink-0 text-right">
                      <p className="text-lg font-bold text-[var(--kb-text)]">{topBatter.runs}</p>
                      <p className="text-[11px] text-[var(--kb-text-muted)]">
                        ({topBatter.ballsFaced}b)
                      </p>
                    </div>
                  </button>
                )}

                {bestBowler && (
                  <button
                    type="button"
                    onClick={() =>
                      setPlayerDetail({
                        kind: 'bowler',
                        player: bestBowler,
                        teamName: activeInn.bowlingTeam.name,
                        teamWickets: activeInn.wickets,
                      })
                    }
                    className="kb-card kb-press kb-card-pad flex w-full items-center justify-between gap-3 text-left hover:bg-[var(--kb-surface-elevated)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--kb-wicket-soft)] text-[var(--kb-wicket-text)]">
                        <Shield className="size-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                          Best bowling
                        </p>
                        <p className="truncate text-sm font-bold text-[var(--kb-text)]">
                          {bestBowler.name}
                        </p>
                      </div>
                    </div>
                    <div className="kb-num shrink-0 text-right">
                      <p className="text-lg font-bold text-[var(--kb-wicket-text)]">
                        {bestBowler.wickets}–{bestBowler.runsConceded}
                      </p>
                      <p className="text-[11px] text-[var(--kb-text-muted)]">
                        ({bestBowler.overs} ov)
                      </p>
                    </div>
                  </button>
                )}

                <section className="kb-card kb-card-pad">
                  <p className="mb-2.5 text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                    Phase scoring
                  </p>
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    <StatTile label="PP 1–6" value={phaseRuns(0, 5)} />
                    <StatTile label="Mid 7–15" value={phaseRuns(6, 14)} />
                    <StatTile label="Death" value={phaseRuns(15, 19)} />
                  </dl>
                </section>
              </>
            )}
          </aside>
        }
      />

      <PlayerDetailDrawer detail={playerDetail} onClose={() => setPlayerDetail(null)} />
    </div>
  );
}
