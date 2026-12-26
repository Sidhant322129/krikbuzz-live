import { memo, useEffect, useState, type RefObject } from 'react';
import { Check, Info, Maximize2, Minimize2, Radio, Share2 } from 'lucide-react';
import type { BallWsMessage, ScorecardMatchResult, WsConnectionState } from '@krikbuzz/shared';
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
  latestSeq?: number;
  baselineSeq?: number | null;
  latestBallReplayed?: boolean;
  backLive?: boolean;
  cycleId?: string | null;
  recoveredCount?: number;
  reconnectCount?: number;
  lastSyncAt?: string | null;
  cacheSyncedAt?: string | null;
  aiProvenance?: 'ai' | 'fallback' | null;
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

/**
 * Original lime cricket ball artwork ported from Krikbuzz-Motion.html.
 * Placed safely in the right negative space so it never covers team names or score digits.
 */
const CricketBallOrb = memo(function CricketBallOrb({
  rollKey,
  animate,
}: {
  rollKey: number;
  animate: boolean;
}) {
  return (
    <svg
      className="pointer-events-none absolute -top-2 -right-3 -z-10 h-[86%] w-[44%] max-w-[380px] opacity-85 sm:top-0 sm:right-0 sm:h-full sm:w-[50%] sm:opacity-100"
      viewBox="0 0 400 360"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <radialGradient id="kb-orb-shade" cx=".34" cy=".22" r=".87">
          <stop stopColor="#ebffbe" />
          <stop offset=".42" stopColor="#b7f866" />
          <stop offset=".75" stopColor="#83d037" />
          <stop offset=".95" stopColor="#3a8229" />
          <stop offset="1" stopColor="#1e5322" />
        </radialGradient>
        <pattern id="kb-orb-grain" patternUnits="userSpaceOnUse" width="4" height="4">
          <circle cx="1" cy="1" r=".7" fill="#245713" opacity=".38" />
        </pattern>
        <linearGradient id="kb-orb-speed">
          <stop stopColor="#a7f967" stopOpacity="0" />
          <stop offset="1" stopColor="#bfff80" stopOpacity=".6" />
        </linearGradient>
        <path id="kb-orb-seam" d="M-92 -25 Q0 14 92 -25" fill="none" />
        <clipPath id="kb-orb-clip">
          <circle r="90" />
        </clipPath>
      </defs>
      <g transform="rotate(-29 258 158)" stroke="url(#kb-orb-speed)" fill="none">
        <path d="M-20 100H240M-50 135H223M-15 199H205M-15 226H211" />
        <path d="M-30 119H230M-40 210H230" strokeWidth="4" />
        <path d="M-20 170H180" strokeDasharray="6 5" />
        <ellipse cx="248" cy="160" rx="181" ry="55" opacity=".55" />
        <ellipse cx="248" cy="160" rx="196" ry="67" opacity=".28" />
      </g>
      <g transform="translate(258 152)">
        <g key={rollKey} className={animate ? 'kb-animate-orb-roll' : ''}>
          <circle r="90" fill="url(#kb-orb-shade)" />
          <circle r="90" fill="url(#kb-orb-grain)" />
          <g clipPath="url(#kb-orb-clip)">
            <g transform="rotate(-36)">
              <use href="#kb-orb-seam" stroke="#578821" strokeWidth="25" opacity=".4" />
              <use href="#kb-orb-seam" stroke="#b2ef65" strokeWidth="22" />
              <use href="#kb-orb-seam" stroke="#457628" strokeWidth="2.7" />
              <g stroke="#31561f" strokeWidth="2" strokeDasharray="2 3">
                <use href="#kb-orb-seam" y="4" />
                <use href="#kb-orb-seam" y="9" />
                <use href="#kb-orb-seam" y="-4" />
                <use href="#kb-orb-seam" y="-9" />
              </g>
              <use href="#kb-orb-seam" stroke="#eaff98" strokeWidth="1.2" y="-1.8" />
            </g>
          </g>
        </g>
      </g>
      <path d="M100 259 Q220 266 356 130" fill="none" stroke="#e5ffbc" opacity=".7" />
      <g fill="#c6fa85">
        <circle cx="110" cy="234" r="3" />
        <circle cx="343" cy="142" r="4" />
        <circle cx="128" cy="105" r="2" />
        <circle cx="344" cy="229" r="2" />
      </g>
    </svg>
  );
});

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
  latestSeq,
  baselineSeq = null,
  latestBallReplayed = false,
  backLive = false,
  cycleId: _cycleId,
  recoveredCount = 0,
  reconnectCount = 0,
  lastSyncAt = null,
  cacheSyncedAt = null,
  aiProvenance = null,
}: MatchHeroScoreboardProps) {
  const [showDiag, setShowDiag] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastSyncMs = lastSyncAt ? Date.parse(lastSyncAt) : null;
  const lastBallAgeSec =
    lastSyncMs !== null && Number.isFinite(lastSyncMs)
      ? Math.max(0, Math.floor((nowMs - lastSyncMs) / 1000))
      : null;
  const isScoreStale = status === 'LIVE' && lastBallAgeSec !== null && lastBallAgeSec >= 12;

  useEffect(() => {
    if (status !== 'LIVE' && !showDiag) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, [status, showDiag]);
  const { currentOver, earlierBalls, currentOverLabel } = splitCurrentOver(recentBalls, overs);
  const teamParts = cleanTitle.split(/\s+vs\.?\s+/i);
  const teamA = teamParts[0]?.trim() || homeCode;
  const teamB = teamParts[1]?.trim() || awayCode;
  const currentOverRuns = currentOver.reduce((sum, b) => sum + (b.totalRuns ?? 0), 0);
  const isNewLiveDelivery =
    status === 'LIVE' &&
    !latestBallReplayed &&
    typeof latestSeq === 'number' &&
    baselineSeq !== null &&
    latestSeq > baselineSeq;
  const animateLive = isNewLiveDelivery && !prefs.lowDataMode && !prefs.motionReduced;

  const latestChip = recentBalls[0] ? getDeliveryChipMeta(recentBalls[0]) : null;

  return (
    <section
      id="section-live"
      ref={scoreboardRef}
      aria-labelledby="live-match-heading"
      className={`kb-hero-surface kb-animate-enter isolate relative flex scroll-mt-24 flex-col justify-between gap-3.5 overflow-hidden p-4 sm:p-6 ${
        activeEvent?.kind === 'wicket'
          ? 'ring-2 ring-[var(--kb-wicket)]/70'
          : activeEvent?.kind === 'six'
            ? 'ring-2 ring-[var(--kb-lime)]/70'
            : activeEvent?.kind === 'four'
              ? 'ring-2 ring-[var(--kb-four)]/70'
              : ''
      }`}
    >
      <CricketBallOrb rollKey={latestSeq ?? 0} animate={animateLive} />

      {/* Top Status & Compact Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-[var(--kb-lime)] uppercase"
            title={`Stream status: ${badge.label}`}
          >
            <span className="relative flex h-2 w-2">
              {status === 'LIVE' && !prefs.lowDataMode && (
                <span className="kb-animate-live-ping absolute inline-flex h-full w-full rounded-full bg-[var(--kb-lime)]" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  status === 'LIVE' ? 'bg-[var(--kb-lime)]' : badge.dot
                }`}
              />
            </span>
            {badge.label}
          </span>
          {backLive && (
            <span
              role="status"
              aria-live="polite"
              className="kb-animate-settle rounded-full bg-[var(--kb-lime)] px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-[var(--kb-lime-ink)] uppercase"
            >
              Back live
            </span>
          )}
          <span className="text-xs font-medium text-[var(--kb-hero-muted)]">
            T20 &nbsp;/&nbsp; {inningsNumber === 1 ? '1st' : '2nd'} innings
            <span className="hidden sm:inline"> &nbsp;·&nbsp; Simulated Demo</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <WicketAlertsToggle />
          <button
            type="button"
            onClick={onShare}
            aria-label="Share or download scorecard"
            title="Download shareable scorecard image"
            className="kb-press inline-flex h-8 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] font-bold text-white hover:bg-white/20"
          >
            {shareState === 'done' ? (
              <Check className="h-3.5 w-3.5 text-[var(--kb-lime)]" aria-hidden="true" />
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
            className={`kb-press inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold ${
              prefs.focusMode
                ? 'bg-[var(--kb-lime)] text-[var(--kb-lime-ink)]'
                : 'bg-white/10 text-white hover:bg-white/20'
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
          <button
            type="button"
            onClick={() => setShowDiag((v) => !v)}
            aria-expanded={showDiag}
            aria-label="Stream diagnostics"
            title="Connection details & sequence ID"
            className={`kb-press inline-flex h-8 w-8 items-center justify-center rounded-full ${
              showDiag
                ? 'bg-[var(--kb-lime)] text-[var(--kb-lime-ink)]'
                : 'bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
            }`}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {isScoreStale && (
        <div
          role="status"
          aria-live="polite"
          className="inline-flex w-fit items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-1 text-[11px] font-semibold text-amber-200"
        >
          Score update delayed · last delivery {lastBallAgeSec}s ago
        </div>
      )}

      {showDiag && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-black/35 px-3 py-1.5 font-mono text-[11px] text-[var(--kb-hero-muted)] backdrop-blur-xs"
        >
          <span>
            Status: <strong className="text-white">{status}</strong>
          </span>
          {typeof latestSeq === 'number' && (
            <span>
              Seq: <strong className="kb-num text-[var(--kb-lime)]">{latestSeq}</strong>
            </span>
          )}
          <span>
            Recovered: <strong className="kb-num text-white">{recoveredCount}</strong>
          </span>
          <span>
            Reconnects: <strong className="kb-num text-white">{reconnectCount}</strong>
          </span>
          <span>
            Last sync:{' '}
            <strong className="text-white">
              {lastSyncAt ? new Date(lastSyncAt).toLocaleTimeString() : '—'}
            </strong>
          </span>
          {lastBallAgeSec !== null && (
            <span>
              Last ball age: <strong className="kb-num text-white">{lastBallAgeSec}s</strong>
            </span>
          )}
          {cacheSyncedAt && (
            <span>
              Cache age:{' '}
              <strong className="kb-num text-white">
                {Math.max(0, Math.round((nowMs - Date.parse(cacheSyncedAt)) / 1000))}s
              </strong>
            </span>
          )}
          <span>
            AI source: <strong className="text-white">{aiProvenance ?? '—'}</strong>
          </span>
          <span>
            RTT: <strong className="text-white">unmeasured</strong>
          </span>
        </div>
      )}

      {/* Teams + Giant Tabular Score */}
      <div className="max-w-[74%] sm:max-w-[66%]">
        <div className="mb-2 flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex h-6 items-center justify-center rounded-full bg-white/12 px-2.5 text-[10px] font-bold tracking-wider text-white"
          >
            {homeCode}
          </span>
          <span className="text-[11px] font-semibold text-white/45" aria-hidden="true">
            vs
          </span>
          <span
            aria-hidden="true"
            className="inline-flex h-6 items-center justify-center rounded-full bg-white/8 px-2.5 text-[10px] font-bold tracking-wider text-white/80"
          >
            {awayCode}
          </span>
        </div>
        <h1
          id="live-match-heading"
          tabIndex={-1}
          className="scroll-mt-24 rounded-md text-[20px] leading-[1.15] font-bold tracking-[-0.035em] text-white focus-visible:outline-2 sm:text-[26px] lg:text-[29px]"
        >
          {teamParts.length >= 2 ? (
            <>
              {teamA} <span className="text-[0.72em] font-normal text-[#9da5a4]">vs</span>
              <br />
              {teamB}
            </>
          ) : (
            cleanTitle
          )}
        </h1>

        <div className="mt-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-1" aria-live="polite">
          <p className="text-[54px] leading-[1.04] font-bold tracking-[-0.07em] text-white sm:text-[74px] lg:text-[86px]">
            <RollingScore value={`${totalRuns}/${wickets}`} />
          </p>
          <span className="kb-num text-[15px] font-bold text-[#ced0ce] sm:text-[18px]">
            {overs} overs
          </span>
        </div>

        <dl className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px]">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-[12px] text-[var(--kb-hero-muted)]">Run rate</dt>
            <dd className="kb-num font-bold text-white">{runRate.toFixed(2)}</dd>
          </div>
          {typeof requiredRunRate === 'number' && requiredRunRate > 0 && !result && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-[12px] text-[var(--kb-four)]">Req rate</dt>
              <dd className="kb-num font-bold text-[var(--kb-four)]">
                {requiredRunRate.toFixed(2)}
              </dd>
            </div>
          )}
          {typeof remainingLegalBalls === 'number' && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-[12px] text-[var(--kb-hero-muted)]">Balls left</dt>
              <dd className="kb-num font-bold text-white">{remainingLegalBalls}</dd>
            </div>
          )}
        </dl>

        {/* Chase progress */}
        {targetRuns && !result && chaseProgress !== null && (
          <div className="mt-3 max-w-xs">
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[#ced0ce]">
                Target <strong className="kb-num text-white">{targetRuns}</strong>
                {runsNeeded !== null && (
                  <>
                    {' '}
                    · Need <strong className="kb-num text-[var(--kb-lime)]">{runsNeeded}</strong>
                  </>
                )}
              </span>
              <span className="kb-num text-[var(--kb-hero-muted)]">{chaseProgress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="kb-bar-fill h-full w-full rounded-full bg-[var(--kb-lime)]"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, chaseProgress / 100))})` }}
              />
            </div>
          </div>
        )}

        {result && (
          <p
            aria-live="polite"
            className="kb-animate-settle mt-2.5 inline-flex items-center rounded-full bg-[var(--kb-lime)]/15 px-3 py-1 text-xs font-bold text-[var(--kb-lime)]"
          >
            {result.summary}
          </p>
        )}

        {isFreeHit && (
          <div className="mt-2.5 inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--kb-lime)] px-3 py-0.5 text-[11px] font-extrabold tracking-wide text-[var(--kb-lime-ink)] uppercase">
            <Radio className="h-3 w-3" aria-hidden="true" />
            Free Hit
          </div>
        )}
      </div>

      {/* Fixed-height Broadcast Event Slot — zero layout shift during live boundaries/wickets */}
      <div className="flex min-h-[44px] items-center">
        {activeEvent ? (
          <div className="w-full">
            <CricketEventRibbon event={activeEvent} />
          </div>
        ) : (
          <div className="flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs text-[var(--kb-hero-muted)]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--kb-lime)]"
              aria-hidden="true"
            />
            {latestChip ? (
              <span className="truncate">
                Latest delivery:{' '}
                <strong className="font-bold text-white">{latestChip.label}</strong>
                {` · ${currentOverLabel}`}
              </span>
            ) : (
              <span className="truncate">Ready for the next live delivery</span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Current Over Strip */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--kb-hero-divider)] pt-3.5">
        <span className="shrink-0 text-[12px] font-medium text-[var(--kb-hero-muted)]">
          {currentOverLabel}
        </span>

        <div className="flex flex-wrap items-center gap-1.5" aria-label="Recent deliveries">
          {recentBalls.length === 0 ? (
            <span className="text-xs text-[var(--kb-hero-muted)]">Waiting for next delivery…</span>
          ) : (
            <>
              <div
                className="flex flex-wrap items-center gap-1.5"
                aria-label={`${currentOverLabel} deliveries`}
              >
                {currentOver.map((b, idx) => {
                  const chip = getDeliveryChipMeta(b);
                  const isNeutral =
                    !b.isWicket && b.extraType === 'none' && b.totalRuns !== 4 && b.totalRuns !== 6;
                  return (
                    <span
                      key={b.seq}
                      title={chip.label}
                      aria-label={chip.label}
                      className={`kb-num inline-flex h-[31px] min-w-[31px] items-center justify-center px-1.5 text-[13px] font-bold sm:h-[33px] sm:min-w-[33px] ${
                        isNeutral
                          ? 'rounded-full bg-[var(--kb-hero-chip)] text-white'
                          : chip.className
                      } ${idx === 0 && animateLive ? 'kb-animate-chip ring-2 ring-white/30' : ''}`}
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
                    className="hidden h-5 w-px bg-white/15 sm:inline-block"
                  />
                  <div
                    className="hidden flex-wrap items-center gap-1 opacity-75 sm:flex"
                    aria-label="Earlier deliveries"
                  >
                    {earlierBalls.slice(0, 4).map((b) => {
                      const chip = getDeliveryChipMeta(b);
                      const isNeutral =
                        !b.isWicket &&
                        b.extraType === 'none' &&
                        b.totalRuns !== 4 &&
                        b.totalRuns !== 6;
                      return (
                        <span
                          key={b.seq}
                          title={chip.label}
                          aria-label={chip.label}
                          className={`kb-num inline-flex h-[26px] min-w-[26px] items-center justify-center px-1 text-[11px] font-bold ${
                            isNeutral ? 'rounded-full bg-white/10 text-white/80' : chip.className
                          }`}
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

        <strong className="kb-num ml-auto text-[13px] font-bold text-white">
          +{currentOverRuns} runs
        </strong>
      </div>
    </section>
  );
}
