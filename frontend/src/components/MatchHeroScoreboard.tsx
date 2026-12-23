import type { RefObject } from 'react';
import { Check, Maximize2, Minimize2, Radio, Share2 } from 'lucide-react';
import type {
  BallWsMessage,
  ScorecardBatterRow,
  ScorecardBowlerRow,
  ScorecardMatchResult,
  ScorecardPartnership,
  WsConnectionState,
} from '@krikbuzz/shared';
import type { ActiveCricketEvent } from '../hooks/useCricketEventController';
import type { UserPreferences } from '../hooks/usePreferences';
import { getDeliveryChipMeta } from '../lib/delivery';
import { CricketEventRibbon } from './CricketEventRibbon';
import { PreferencesPopover } from './PreferencesPopover';
import { RollingScore } from './RollingScore';
import { WicketAlertsToggle } from './WicketAlertsToggle';

export type RecentBallItem =
  | BallWsMessage
  | {
      seq: number;
      totalRuns: number;
      extraType: string;
      isWicket: boolean;
      overNumber?: number;
      inningsNumber?: number;
    };

interface MatchHeroScoreboardProps {
  scoreboardRef: RefObject<HTMLElement | null>;
  cleanTitle: string;
  homeCode: string;
  awayCode: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  overs: string;
  runRate: number;
  requiredRunRate?: number | null;
  remainingLegalBalls?: number;
  targetRuns?: number | null;
  runsNeeded: number | null;
  chaseProgress: number | null;
  result?: ScorecardMatchResult | null;
  currentBatters: ScorecardBatterRow[];
  currentBowler: ScorecardBowlerRow | null;
  currentPartnership: ScorecardPartnership | null;
  recentBalls: RecentBallItem[];
  isFreeHit: boolean;
  status: WsConnectionState;
  badge: { label: string; dot: string; className: string };
  activeEvent: ActiveCricketEvent | null;
  shareState: 'idle' | 'done';
  onShare: () => void;
  prefs: UserPreferences;
  onToggleCelebrations: () => void;
  onToggleLowData: () => void;
  onToggleMotion: () => void;
  onToggleFocus: () => void;
}

function splitCurrentOver(
  balls: RecentBallItem[],
  oversStr: string,
): { currentOver: RecentBallItem[]; earlierBalls: RecentBallItem[]; currentOverLabel: string } {
  if (balls.length === 0) {
    return { currentOver: [], earlierBalls: [], currentOverLabel: 'This over' };
  }

  const [ovWholeStr, ovBallStr] = oversStr.split('.');
  const ovWhole = Number.parseInt(ovWholeStr ?? '0', 10) || 0;
  const ovBalls = Number.parseInt(ovBallStr ?? '0', 10) || 0;
  const activeOverNumber = ovBalls === 0 && ovWhole > 0 ? ovWhole - 1 : ovWhole;

  const hasOverMetadata = balls.some((b) => typeof b.overNumber === 'number');
  if (hasOverMetadata) {
    const firstOver =
      typeof balls[0]?.overNumber === 'number' ? balls[0].overNumber : activeOverNumber;
    const firstInnings = balls[0]?.inningsNumber;
    const currentOver: RecentBallItem[] = [];
    const earlierBalls: RecentBallItem[] = [];
    for (const b of balls) {
      if (
        typeof b.overNumber === 'number' &&
        b.overNumber === firstOver &&
        (firstInnings === undefined ||
          b.inningsNumber === undefined ||
          b.inningsNumber === firstInnings)
      ) {
        currentOver.push(b);
      } else {
        earlierBalls.push(b);
      }
    }
    return {
      currentOver,
      earlierBalls,
      currentOverLabel: `Over ${firstOver + 1}`,
    };
  }

  const countInOver = ovBalls === 0 ? 6 : ovBalls;
  return {
    currentOver: balls.slice(0, countInOver),
    earlierBalls: balls.slice(countInOver),
    currentOverLabel: `Over ${activeOverNumber + 1}`,
  };
}

export function MatchHeroScoreboard({
  scoreboardRef,
  cleanTitle,
  homeCode,
  awayCode,
  inningsNumber,
  totalRuns,
  wickets,
  overs,
  runRate,
  requiredRunRate,
  remainingLegalBalls,
  targetRuns,
  runsNeeded,
  chaseProgress,
  result,
  currentBatters,
  currentBowler,
  currentPartnership,
  recentBalls,
  isFreeHit,
  status,
  badge,
  activeEvent,
  shareState,
  onShare,
  prefs,
  onToggleCelebrations,
  onToggleLowData,
  onToggleMotion,
  onToggleFocus,
}: MatchHeroScoreboardProps) {
  const { currentOver, earlierBalls, currentOverLabel } = splitCurrentOver(recentBalls, overs);

  return (
    <section
      id="section-live"
      ref={scoreboardRef}
      aria-labelledby="live-match-heading"
      className={`kb-scoreboard-surface kb-animate-enter scroll-mt-20 overflow-hidden rounded-2xl border bg-[var(--kb-surface)] p-4 shadow-[var(--kb-shadow-md)] transition-colors sm:p-6 ${
        activeEvent?.kind === 'wicket'
          ? 'border-[var(--kb-wicket)]/55'
          : activeEvent?.kind === 'six'
            ? 'border-[var(--kb-six)]/55'
            : activeEvent?.kind === 'four'
              ? 'border-[var(--kb-four)]/55'
              : 'border-[var(--kb-border)]'
      }`}
    >
      {/* Top Meta & Utility Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--kb-border)]/70 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-md bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-xs font-bold text-[var(--kb-text-secondary)]">
            Innings {inningsNumber}
          </span>
          <span className="text-xs font-semibold text-[var(--kb-text-muted)]">
            T20 · Simulated Demo
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <WicketAlertsToggle />
          <button
            type="button"
            onClick={onShare}
            aria-label="Share or download scorecard"
            title="Download shareable scorecard image"
            className="kb-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 text-xs font-semibold text-[var(--kb-text-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]"
          >
            {shareState === 'done' ? (
              <Check className="h-3.5 w-3.5 text-[var(--kb-accent)]" aria-hidden="true" />
            ) : (
              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{shareState === 'done' ? 'Saved' : 'Share'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleFocus}
            aria-pressed={prefs.focusMode}
            title="Match Focus Mode (shortcut: F)"
            className={`kb-press inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${
              prefs.focusMode
                ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]'
            }`}
          >
            {prefs.focusMode ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{prefs.focusMode ? 'Exit focus' : 'Focus'}</span>
          </button>
          <PreferencesPopover
            prefs={prefs}
            onToggleCelebrations={onToggleCelebrations}
            onToggleLowData={onToggleLowData}
            onToggleMotion={onToggleMotion}
            onToggleFocus={onToggleFocus}
          />
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold tracking-wide uppercase ${badge.className}`}
          >
            <span className="relative flex h-2 w-2">
              {status === 'LIVE' && !prefs.lowDataMode && (
                <span
                  className={`kb-animate-live-ping absolute inline-flex h-full w-full rounded-full ${badge.dot}`}
                />
              )}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${badge.dot}`} />
            </span>
            {badge.label}
          </span>
        </div>
      </div>

      {/* Main Broadcast Score + Live Context */}
      <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left: Teams, Focal Score & Grouped Match Rates */}
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex h-8 min-w-11 items-center justify-center rounded-lg bg-[var(--kb-accent)] px-2 text-xs font-extrabold tracking-wide text-[#080D16]">
              {homeCode}
            </span>
            <h1
              id="live-match-heading"
              className="text-lg font-bold tracking-tight text-[var(--kb-text)] sm:text-xl lg:text-2xl"
            >
              {cleanTitle}
            </h1>
            <span className="inline-flex h-8 min-w-11 items-center justify-center rounded-lg bg-[var(--kb-surface-elevated)] px-2 text-xs font-extrabold tracking-wide text-[var(--kb-text-secondary)]">
              {awayCode}
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-x-7 gap-y-3">
            <p className="text-5xl leading-none font-extrabold tracking-tight text-[var(--kb-text)] sm:text-6xl lg:text-[64px]">
              <RollingScore value={`${totalRuns}/${wickets}`} />
            </p>

            {/* Grouped Rates Strip (hairline divider, no box-in-box) */}
            <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-2 border-l border-[var(--kb-border)] pl-5">
              <div>
                <dt className="text-xs font-semibold text-[var(--kb-text-muted)]">Overs</dt>
                <dd className="kb-num text-lg font-bold text-[var(--kb-text)] sm:text-xl">
                  {overs}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-[var(--kb-text-muted)]">CRR</dt>
                <dd className="kb-num text-lg font-bold text-[var(--kb-text)] sm:text-xl">
                  {runRate.toFixed(2)}
                </dd>
              </div>
              {typeof requiredRunRate === 'number' && requiredRunRate > 0 && !result && (
                <div>
                  <dt className="text-xs font-semibold text-[var(--kb-four)]">RRR</dt>
                  <dd className="kb-num text-lg font-bold text-[var(--kb-four)] sm:text-xl">
                    {requiredRunRate.toFixed(2)}
                  </dd>
                </div>
              )}
              {typeof remainingLegalBalls === 'number' && (
                <div>
                  <dt className="text-xs font-semibold text-[var(--kb-text-muted)]">Balls left</dt>
                  <dd className="kb-num text-lg font-bold text-[var(--kb-text)] sm:text-xl">
                    {remainingLegalBalls}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {/* Chase Progress Bar (GPU scaleX transform) */}
          {targetRuns && !result && chaseProgress !== null && (
            <div className="mt-4 max-w-md">
              <div className="mb-1.5 flex items-center justify-between text-xs font-medium">
                <span className="text-[var(--kb-text-secondary)]">
                  Target <strong className="kb-num text-[var(--kb-text)]">{targetRuns}</strong>
                  {runsNeeded !== null && (
                    <>
                      {' '}
                      · Need <strong className="kb-num text-[var(--kb-four)]">
                        {runsNeeded}
                      </strong>{' '}
                      runs
                    </>
                  )}
                </span>
                <span className="kb-num text-[var(--kb-text-muted)]">{chaseProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--kb-surface-elevated)]">
                <div
                  className="kb-bar-fill h-full w-full rounded-full bg-gradient-to-r from-[var(--kb-accent)] to-[var(--kb-four)]"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, chaseProgress / 100))})` }}
                />
              </div>
            </div>
          )}

          {result && (
            <p className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[var(--kb-six-soft)] px-3 py-1.5 text-xs font-bold text-[var(--kb-six)]">
              {result.summary}
            </p>
          )}
        </div>

        {/* Right: Active Batters (R, B, SR), Bowler & Partnership */}
        {(currentBatters.length > 0 || currentBowler || currentPartnership || isFreeHit) && (
          <div className="flex flex-col gap-3 border-t border-[var(--kb-border)]/70 pt-4 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
            {currentBatters.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--kb-text-muted)]">
                  <span>At the crease</span>
                  <span className="kb-num">R (B) · SR</span>
                </div>
                <div className="flex flex-col divide-y divide-[var(--kb-border)]/50">
                  {currentBatters.map((bat, idx) => (
                    <div
                      key={bat.playerId}
                      className="flex items-center justify-between gap-2 py-1.5 text-xs sm:text-sm"
                    >
                      <span className="truncate font-semibold text-[var(--kb-text)]">
                        {bat.name}
                        {idx === 0 && (
                          <span className="ml-1 text-[var(--kb-accent)]" aria-label="striker">
                            *
                          </span>
                        )}
                      </span>
                      <span className="kb-num shrink-0 font-mono text-xs sm:text-sm">
                        <strong className="font-bold text-[var(--kb-text)]">{bat.runs}</strong>
                        <span className="ml-0.5 text-[var(--kb-text-muted)]">
                          ({bat.ballsFaced})
                        </span>
                        <span className="ml-2 text-xs text-[var(--kb-text-secondary)]">
                          SR {bat.strikeRate.toFixed(1)}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {currentBowler && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--kb-border)]/60 pt-2.5 text-xs sm:text-sm">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--kb-text-muted)]">Bowler</p>
                  <p className="truncate font-semibold text-[var(--kb-text)]">
                    {currentBowler.name}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="kb-num font-mono font-bold text-[var(--kb-text)]">
                    {currentBowler.wickets}-{currentBowler.runsConceded}
                  </p>
                  <p className="kb-num font-mono text-xs text-[var(--kb-text-muted)]">
                    {currentBowler.overs} ov · Econ {currentBowler.economy.toFixed(1)}
                  </p>
                </div>
              </div>
            )}

            {currentPartnership && (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--kb-border)]/60 pt-2.5 text-xs">
                <span className="truncate text-[var(--kb-text-muted)]">
                  Partnership:{' '}
                  <span className="font-semibold text-[var(--kb-text-secondary)]">
                    {currentPartnership.batter1Name} &amp; {currentPartnership.batter2Name}
                  </span>
                </span>
                <span className="kb-num shrink-0 font-mono font-bold text-[var(--kb-accent)]">
                  {currentPartnership.runs} ({currentPartnership.balls})
                </span>
              </div>
            )}

            {isFreeHit && (
              <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--kb-freehit-soft)] px-3 py-1 text-xs font-extrabold tracking-wide text-[var(--kb-freehit)] uppercase">
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                Free Hit Active
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inline Broadcast Event Ribbon */}
      {activeEvent && <CricketEventRibbon event={activeEvent} />}

      {/* Recent Deliveries — Current Over Grouped & Separated from Earlier Balls */}
      <div className="mt-5 flex flex-col gap-2.5 border-t border-[var(--kb-border)]/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="shrink-0 text-xs font-semibold text-[var(--kb-text-muted)]">
          Recent Deliveries
        </p>
        <div
          className="flex flex-wrap items-center gap-2 sm:gap-2.5"
          aria-label="Recent deliveries"
        >
          {recentBalls.length === 0 ? (
            <span className="text-xs text-[var(--kb-text-muted)]">Waiting for next delivery…</span>
          ) : (
            <>
              <div
                className="flex flex-wrap items-center gap-1.5"
                aria-label={`${currentOverLabel} deliveries`}
              >
                <span className="mr-0.5 text-xs font-semibold text-[var(--kb-text-secondary)]">
                  {currentOverLabel}
                </span>
                {currentOver.map((b, idx) => {
                  const chip = getDeliveryChipMeta(b);
                  return (
                    <span
                      key={b.seq}
                      title={chip.label}
                      aria-label={chip.label}
                      className={`kb-num inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs sm:h-9 sm:min-w-9 ${chip.className} ${
                        idx === 0 && !prefs.lowDataMode
                          ? 'kb-animate-chip ring-2 ring-[var(--kb-accent-ring)]'
                          : ''
                      }`}
                    >
                      {chip.text}
                    </span>
                  );
                })}
              </div>

              {earlierBalls.length > 0 && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden h-6 w-px bg-[var(--kb-border-strong)] sm:inline-block"
                  />
                  <div
                    className="flex flex-wrap items-center gap-1.5 opacity-80"
                    aria-label="Earlier deliveries"
                  >
                    {earlierBalls.map((b) => {
                      const chip = getDeliveryChipMeta(b);
                      return (
                        <span
                          key={b.seq}
                          title={chip.label}
                          aria-label={chip.label}
                          className={`kb-num inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs ${chip.className}`}
                        >
                          {chip.text}
                        </span>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
