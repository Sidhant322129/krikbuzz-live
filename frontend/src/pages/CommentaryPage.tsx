import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { HistoricalSnapshotResponse } from '@krikbuzz/shared';
import { useMatchSession } from '../context/MatchSessionContext';
import { ContextualMatchStrip } from '../components/ContextualMatchStrip';
import { AiCommentaryFeed } from '../components/AiCommentaryFeed';
import { InningsSummaryCard } from '../components/InningsSummaryCard';
import { AtTheCreaseCard } from '../components/AtTheCreaseCard';
import { MatchMomentPanel } from '../components/MatchMomentPanel';
import { DashboardSplitGrid, PageHeader } from '../components/layout/DashboardPrimitives';

/**
 * Dedicated Ball-by-Ball Commentary Page (`/matches/:matchId/commentary`).
 * Primary: Full expandable, over-grouped event timeline + Match Time Machine (`?seq=N`).
 * Sidebar: Sticky live batters/bowler, last completed over, recent wickets, and summary.
 */
export function CommentaryPage() {
  const ctx = useMatchSession();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [momentSnapshot, setMomentSnapshot] = useState<HistoricalSnapshotResponse | null>(null);
  const [momentLoading, setMomentLoading] = useState(false);
  const [momentError, setMomentError] = useState<string | null>(null);

  const rawSeq = searchParams.get('seq');
  const parsedSeq = rawSeq !== null ? Number(rawSeq) : NaN;
  const targetSeq = Number.isSafeInteger(parsedSeq) && parsedSeq > 0 ? parsedSeq : null;
  const hasInvalidSeq = rawSeq !== null && targetSeq === null;

  useEffect(() => {
    if (targetSeq === null) {
      setMomentSnapshot(null);
      setMomentLoading(false);
      setMomentError(null);
      return;
    }

    const controller = new AbortController();
    setMomentLoading(true);
    setMomentError(null);

    fetch(`/api/matches/${encodeURIComponent(ctx.matchId)}/snapshot?seq=${targetSeq}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `Moment #${targetSeq} is unavailable (HTTP ${res.status})`);
        }
        return (await res.json()) as HistoricalSnapshotResponse;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (!data || typeof data.seq !== 'number' || !data.delivery) {
          setMomentSnapshot(null);
          setMomentLoading(false);
          setMomentError(`Historical snapshot details unavailable for seq #${targetSeq}.`);
          return;
        }
        setMomentSnapshot(data);
        setMomentLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setMomentSnapshot(null);
        setMomentLoading(false);
        setMomentError(err instanceof Error ? err.message : 'Unable to load historical moment.');
      });

    return () => controller.abort();
  }, [ctx.matchId, targetSeq]);

  if (!ctx.snapshot) return null;

  const handleClearTargetSeq = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('seq');
    setSearchParams(next, { replace: true });
  };

  const handleReturnToLive = () => {
    const encodedMatchId = encodeURIComponent(ctx.matchId);
    const livePath = ctx.matchId === 'demo' ? '/' : `/matches/${encodedMatchId}`;
    navigate(livePath, { state: { focusTarget: 'live' } });
  };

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
          <>
            {hasInvalidSeq && (
              <div
                role="status"
                aria-live="polite"
                className="mb-3 flex items-center justify-between gap-2 rounded-[16px] bg-[var(--kb-warning-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--kb-warning)]"
              >
                <span>Requested delivery sequence is invalid. Showing latest commentary.</span>
                <button
                  type="button"
                  onClick={handleClearTargetSeq}
                  className="rounded-md px-2 py-0.5 font-bold underline hover:opacity-80"
                >
                  Dismiss
                </button>
              </div>
            )}

            {targetSeq !== null && (
              <MatchMomentPanel
                key={`${ctx.matchId}:${targetSeq}`}
                matchId={ctx.matchId}
                seq={targetSeq}
                liveLastSeq={ctx.currentSeq}
                snapshot={momentSnapshot}
                loading={momentLoading}
                error={momentError}
                onReturnToLive={handleReturnToLive}
                onDismiss={handleClearTargetSeq}
              />
            )}

            <AiCommentaryFeed
              matchId={ctx.matchId}
              reconnectCount={ctx.stream.reconnectCount}
              lastCommentaryReady={ctx.stream.lastCommentaryReady}
              latestSeq={ctx.currentSeq}
              currentCycleId={ctx.currentCycleId}
              fullPage
              externalFilter={ctx.commentaryFilter}
              onFilterChange={ctx.setCommentaryFilter}
              targetSeq={targetSeq}
              onClearTargetSeq={handleClearTargetSeq}
              motionReduced={ctx.prefs.motionReduced}
              lowDataMode={ctx.prefs.lowDataMode}
            />
          </>
        }
        rail={
          <aside aria-label="Match context" className="flex flex-col gap-4 lg:sticky lg:top-[84px]">
            <AtTheCreaseCard
              battingTeamName={ctx.activeInningsData?.battingTeam.name}
              currentBatters={ctx.currentBatters}
              currentBowler={ctx.currentBowler}
              currentPartnership={ctx.currentPartnership}
              strikerId={ctx.strikerId}
              creaseUpdating={ctx.creaseUpdating}
              isLive={ctx.activeInningsData?.status === 'live'}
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
                      <li key={fow.seq}>
                        <button
                          type="button"
                          onClick={() => {
                            const next = new URLSearchParams(searchParams);
                            next.set('seq', String(fow.seq));
                            setSearchParams(next);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl bg-[var(--kb-wicket-soft)] px-3 py-2 text-left hover:ring-1 hover:ring-[var(--kb-wicket)]"
                        >
                          <span className="truncate font-semibold text-[var(--kb-text)]">
                            {fow.playerName}
                          </span>
                          <span className="kb-num shrink-0 font-bold text-[var(--kb-wicket-text)]">
                            {fow.wicketNumber}–{fow.score} ({fow.overs})
                          </span>
                        </button>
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
