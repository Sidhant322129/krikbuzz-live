import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, MessageSquare, Sparkles } from 'lucide-react';
import { useMatchSession } from '../context/MatchSessionContext';
import { MatchHeroScoreboard } from '../components/MatchHeroScoreboard';
import { PredictionPanel } from '../components/PredictionPanel';
import { AtTheCreaseCard } from '../components/AtTheCreaseCard';
import { MatchAnalyticsPanel } from '../components/MatchAnalyticsPanel';
import { StreakCard } from '../components/StreakCard';
import { LeaderboardCard } from '../components/LeaderboardCard';
import { AiCommentaryFeed } from '../components/AiCommentaryFeed';
import { InningsSummaryCard } from '../components/InningsSummaryCard';
import { ExpandableModal } from '../components/ExpandablePanel';
import { CardHeaderAction, DashboardSplitGrid } from '../components/layout/DashboardPrimitives';
import { getDeliveryChipMeta } from '../lib/delivery';

/**
 * Concise Match Command Centre Overview (`/` and `/matches/:matchId`).
 * Uses independent 8-col main / 4-col secondary vertical stacks so card heights
 * in one column NEVER force dead vertical voids in the other.
 * All section links live directly inside their corresponding card headers.
 */
export function LiveOverviewPage() {
  const ctx = useMatchSession();
  const location = useLocation();
  const navigate = useNavigate();
  const scoreboardRef = useRef<HTMLElement | null>(null);
  const [showCompactTicker, setShowCompactTicker] = useState(false);
  const [tvFocusOpen, setTvFocusOpen] = useState(false);

  const base = `/matches/${encodeURIComponent(ctx.matchId)}`;
  const shouldFocusLive =
    (location.state as { focusTarget?: string } | null)?.focusTarget === 'live';
  const hasSnapshot = Boolean(ctx.snapshot);

  // Move focus to the live hero after navigating back from another match route via Return to live.
  useEffect(() => {
    if (!shouldFocusLive || !hasSnapshot) return;
    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const heroEl = document.getElementById('section-live');
      const headingEl = document.getElementById('live-match-heading');
      const prefersReduced =
        ctx.prefs.motionReduced ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (heroEl && typeof heroEl.scrollIntoView === 'function') {
        heroEl.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
      }
      headingEl?.focus({ preventScroll: true });
      navigate(`${location.pathname}${location.search}${location.hash}`, {
        replace: true,
        state: null,
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [
    shouldFocusLive,
    hasSnapshot,
    ctx.prefs.motionReduced,
    location.pathname,
    location.search,
    location.hash,
    navigate,
  ]);

  // Show compact sticky score strip strictly after the main hero scrolls out of view.
  useEffect(() => {
    const el = scoreboardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setShowCompactTicker(!entry.isIntersecting && entry.boundingClientRect.top < 0);
        }
      },
      { threshold: 0.1, rootMargin: '-68px 0px 0px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ctx.snapshot]);

  // Keyboard shortcut F opens TV Focus Mode; never hijack input typing or open menus/dialogs.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable ||
        Boolean(target?.closest?.('[contenteditable="true"]'))
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"], [aria-modal="true"], [role="menu"]')) {
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setTvFocusOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!ctx.snapshot) return null;

  const lastChip = ctx.recentBalls[0] ? getDeliveryChipMeta(ctx.recentBalls[0]) : null;

  return (
    <div className="flex flex-col gap-4 xl:gap-5">
      {/* Sticky Mini Scoreboard (only after hero scrolls out of view) */}
      {showCompactTicker && (
        <div
          role="region"
          aria-label="Compact live score"
          className="kb-animate-slide-down fixed top-[64px] right-0 left-0 z-20 border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur-md sm:top-[68px]"
        >
          <div className="mx-auto flex h-11 max-w-[var(--kb-container-max)] items-center justify-between gap-3 px-3 sm:px-5 lg:px-6">
            <div className="flex min-w-0 items-center gap-2.5 text-xs sm:text-sm">
              <span className="rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-accent-text)]">
                {ctx.battingCode}
              </span>
              <span className="kb-num font-bold text-[var(--kb-text)]">
                {ctx.totalRuns}/{ctx.wickets}
              </span>
              <span className="kb-num text-xs text-[var(--kb-text-muted)]">({ctx.overs} ov)</span>
              <span className="kb-num hidden text-xs text-[var(--kb-text-muted)] sm:inline">
                · RR {ctx.runRate.toFixed(2)}
              </span>
              {lastChip && (
                <span
                  className={`kb-num hidden h-5 min-w-5 items-center justify-center px-1.5 text-[10px] font-bold sm:inline-flex ${lastChip.className}`}
                >
                  {lastChip.text}
                </span>
              )}
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${ctx.badge.className}`}
            >
              <span className={`size-1.5 rounded-full ${ctx.badge.dot}`} aria-hidden="true" />
              {ctx.badge.label}
            </span>
          </div>
        </div>
      )}

      {/* Independent 8-col Main / 4-col Secondary Vertical Stacks (Zero row-coupling gaps) */}
      <DashboardSplitGrid
        ratio="8-4"
        main={
          <>
            {/* Signature Graphite Live Scoreboard */}
            <MatchHeroScoreboard
              scoreboardRef={scoreboardRef}
              cleanTitle={ctx.cleanTitle}
              homeCode={ctx.homeCode}
              awayCode={ctx.awayCode}
              inningsNumber={ctx.inningsNumber}
              totalRuns={ctx.totalRuns}
              wickets={ctx.wickets}
              overs={ctx.overs}
              runRate={ctx.runRate}
              requiredRunRate={ctx.requiredRunRate}
              remainingLegalBalls={ctx.remainingLegalBalls}
              targetRuns={ctx.targetRuns}
              runsNeeded={ctx.runsNeeded}
              chaseProgress={ctx.chaseProgress}
              result={ctx.result}
              recentBalls={ctx.recentBalls}
              isFreeHit={ctx.isFreeHit}
              status={ctx.stream.status}
              badge={ctx.badge}
              activeEvent={ctx.activeEvent}
              shareState={ctx.shareState}
              onShare={() => void ctx.handleShare()}
              prefs={ctx.prefs}
              onToggleCelebrations={ctx.toggleCelebrations}
              onToggleLowData={ctx.toggleLowDataMode}
              onToggleMotion={ctx.toggleMotionReduced}
              onToggleFocus={() => setTvFocusOpen((v) => !v)}
              latestSeq={ctx.currentSeq}
              baselineSeq={ctx.initialStreamSince}
              latestBallReplayed={Boolean(ctx.stream.latestBall?.replayed)}
              backLive={ctx.backLive}
              cycleId={ctx.currentCycleId}
              recoveredCount={ctx.stream.recoveredCount}
              reconnectCount={ctx.stream.reconnectCount}
              lastSyncAt={ctx.stream.lastSyncAt}
              cacheSyncedAt={ctx.offlineSyncedAt}
              aiProvenance={ctx.stream.lastAiProvenance}
            />

            {/* Compact Horizontal At the Crease Strip with integrated Full Scorecard action */}
            <AtTheCreaseCard
              battingTeamName={ctx.activeInningsData?.battingTeam.name}
              currentBatters={ctx.currentBatters}
              currentBowler={ctx.currentBowler}
              currentPartnership={ctx.currentPartnership}
              strikerId={ctx.strikerId}
              creaseUpdating={ctx.creaseUpdating}
              isLive={ctx.activeInningsData?.status === 'live'}
              layout="horizontal"
              headerAction={<CardHeaderAction to={`${base}/scorecard`} label="Full scorecard" />}
            />

            {/* Latest 4 Commentary Events with integrated Time Machine & View All actions */}
            <AiCommentaryFeed
              matchId={ctx.matchId}
              reconnectCount={ctx.stream.reconnectCount}
              lastCommentaryReady={ctx.stream.lastCommentaryReady}
              latestSeq={ctx.currentSeq}
              currentCycleId={ctx.currentCycleId}
              compactLimit={4}
              lowDataMode={ctx.prefs.lowDataMode}
              headerAction={
                <div className="flex items-center gap-2">
                  {ctx.currentSeq > 0 && (
                    <CardHeaderAction
                      to={`${base}/commentary?seq=${Math.max(1, ctx.currentSeq - 1)}`}
                      label="Time Machine"
                    />
                  )}
                  <CardHeaderAction to={`${base}/commentary`} label="All commentary" />
                </div>
              }
            />

            {/* Focused Quick Prompts: Ask AI & Fan Chat */}
            <section
              aria-labelledby="explore-match-heading"
              className="kb-card kb-card-pad grid grid-cols-1 gap-3 md:grid-cols-2"
            >
              <div className="flex min-w-0 flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-4 text-[var(--kb-blue)]" aria-hidden="true" />
                    <h2
                      id="explore-match-heading"
                      className="text-[15px] font-bold tracking-[-0.025em] text-[var(--kb-text)]"
                    >
                      Ask the Match AI
                    </h2>
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--kb-text-muted)]">
                    English &amp; Hinglish factual answers backed by live data.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['Who is top scorer?', 'Last over recap', 'Kitne chhakke lage?'].map((q) => (
                    <Link
                      key={q}
                      to={`${base}/ask`}
                      onClick={() => ctx.setAskDraft(q)}
                      className="kb-press rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--kb-text-secondary)] hover:bg-[var(--kb-blue-soft)] hover:text-[var(--kb-blue)]"
                    >
                      {q}
                    </Link>
                  ))}
                </div>
              </div>

              <Link
                to={`${base}/chat`}
                className="kb-press flex items-center justify-between gap-3 rounded-[16px] bg-[var(--kb-surface-elevated)] p-3.5 hover:bg-[var(--kb-accent-soft)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--kb-orange-soft)] text-[var(--kb-warning)]"
                  >
                    <MessageSquare className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold text-[var(--kb-text)]">
                      Join Fan chat
                    </p>
                    <p className="truncate text-[12px] text-[var(--kb-text-muted)]">
                      AI-moderated live crowd discussion
                    </p>
                  </div>
                </div>
                <ArrowRight
                  className="size-4 shrink-0 text-[var(--kb-text-muted)]"
                  aria-hidden="true"
                />
              </Link>
            </section>
          </>
        }
        rail={
          <>
            {/* Perforated Over Prediction Ticket */}
            <div id="section-predict">
              <PredictionPanel
                matchId={ctx.matchId}
                reconnectCount={ctx.stream.reconnectCount}
                lastPredictionLocked={ctx.stream.lastPredictionLocked}
                lastOverSettled={ctx.stream.lastOverSettled}
                onStatsChange={ctx.setUserPredictionStats}
              />
            </div>

            {/* Compact Run Flow (~2:1 desktop, ~4:3 mobile) with integrated Analytics link */}
            <MatchAnalyticsPanel
              innings={ctx.snapshot.innings ?? []}
              currentInningsNumber={ctx.inningsNumber}
              compact
              headerAction={<CardHeaderAction to={`${base}/analytics`} label="Analytics" />}
            />

            {/* Prediction Streak (authenticated users only) */}
            {ctx.userPredictionStats && <StreakCard stats={ctx.userPredictionStats} />}

            {/* Compact Leaderboard with integrated Rankings link */}
            <LeaderboardCard
              matchId={ctx.matchId}
              reconnectCount={ctx.stream.reconnectCount}
              lastLeaderboardUpdate={ctx.stream.lastLeaderboardUpdate}
              maxRows={5}
              headerAction={<CardHeaderAction to={`${base}/leaderboard`} label="Rankings" />}
              emptyAction={
                <Link
                  to={`${base}/predictions`}
                  className="kb-press inline-flex h-8 items-center gap-1 rounded-full bg-[var(--kb-accent-soft)] px-3.5 text-[12px] font-bold text-[var(--kb-accent-text)] hover:bg-[var(--kb-accent)] hover:text-[var(--kb-accent-ink)]"
                >
                  Predict next over
                </Link>
              }
            />

            {/* Grounded Match Highlights tucked cleanly into the rail when available */}
            <InningsSummaryCard
              matchId={ctx.matchId}
              reconnectCount={ctx.stream.reconnectCount}
              lastSummaryReady={ctx.stream.lastSummaryReady}
              compact
            />
          </>
        }
      />

      {/* TV / Monitor Fullscreen Scoreboard Focus Mode */}
      <ExpandableModal
        open={tvFocusOpen}
        title={`${ctx.cleanTitle} — Focus Scoreboard`}
        subtitle={`Innings ${ctx.inningsNumber} · Press Esc to exit`}
        onClose={() => setTvFocusOpen(false)}
        fullscreenAction
      >
        <div className="flex flex-col gap-5">
          <div className="kb-hero-surface p-6 sm:p-10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold tracking-widest text-[var(--kb-lime)] uppercase">
                {ctx.badge.label} · {ctx.homeCode} vs {ctx.awayCode}
              </span>
              <span className="kb-num text-sm font-semibold text-[var(--kb-hero-muted)]">
                Innings {ctx.inningsNumber}
              </span>
            </div>
            <p className="kb-num mt-4 text-[68px] leading-none font-bold tracking-[-0.06em] text-white sm:text-[108px]">
              {ctx.totalRuns}
              <span className="text-[var(--kb-lime)]">/{ctx.wickets}</span>
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-6 text-base text-[var(--kb-hero-muted)]">
              <span className="kb-num">
                Overs <strong className="text-white">{ctx.overs}</strong>
              </span>
              <span className="kb-num">
                CRR <strong className="text-white">{ctx.runRate.toFixed(2)}</strong>
              </span>
              {ctx.targetRuns !== null && ctx.runsNeeded !== null && (
                <span className="kb-num">
                  Need <strong className="text-[var(--kb-lime)]">{ctx.runsNeeded}</strong> off{' '}
                  <strong className="text-white">{ctx.remainingLegalBalls}</strong>
                </span>
              )}
            </div>
            <div className="mt-6 flex flex-wrap gap-2 border-t border-white/15 pt-5">
              {ctx.recentBalls.slice(0, 8).map((b) => {
                const chip = getDeliveryChipMeta(b);
                return (
                  <span
                    key={b.seq}
                    className={`kb-num inline-flex h-10 min-w-10 items-center justify-center px-2.5 text-sm font-bold ${chip.className}`}
                  >
                    {chip.text}
                  </span>
                );
              })}
            </div>
          </div>

          <AtTheCreaseCard
            battingTeamName={ctx.activeInningsData?.battingTeam.name}
            currentBatters={ctx.currentBatters}
            currentBowler={ctx.currentBowler}
            currentPartnership={ctx.currentPartnership}
            strikerId={ctx.strikerId}
            creaseUpdating={ctx.creaseUpdating}
            isLive={ctx.activeInningsData?.status === 'live'}
            layout="horizontal"
          />
        </div>
      </ExpandableModal>
    </div>
  );
}
