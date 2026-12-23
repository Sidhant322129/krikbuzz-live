import { useEffect, useRef, useState } from 'react';
import { BarChart3, History, Radio, Table2, TrendingUp, Zap } from 'lucide-react';
import type { ScorecardInnings, ScorecardOverSummary } from '@krikbuzz/shared';

interface MatchAnalyticsPanelProps {
  innings: ScorecardInnings[];
  currentInningsNumber: number;
}

type ChartMode = 'worm' | 'manhattan' | 'momentum' | 'table';
type TimelineFilter = 'all' | 'wickets' | 'boundaries' | 'extras';

const CHART_HEIGHT = 276;
const PAD_L = 44;
const PAD_R = 18;
const PAD_T = 22;
const PAD_B = 34;
const INNER_H = CHART_HEIGHT - PAD_T - PAD_B;

function buildPolyline(
  summaries: ScorecardOverSummary[],
  maxOvers: number,
  maxValue: number,
  innerW: number,
  accessor: (s: ScorecardOverSummary) => number,
): string {
  const pts: string[] = [`${PAD_L},${PAD_T + INNER_H}`];
  for (const s of summaries) {
    const x = PAD_L + ((s.overNumber + 1) / maxOvers) * innerW;
    const y = PAD_T + INNER_H - (accessor(s) / maxValue) * INNER_H;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

function buildAreaPath(
  summaries: ScorecardOverSummary[],
  maxOvers: number,
  maxValue: number,
  innerW: number,
  accessor: (s: ScorecardOverSummary) => number,
): string {
  if (summaries.length === 0) return '';
  const baseline = PAD_T + INNER_H;
  const pts: string[] = [`M ${PAD_L} ${baseline}`];
  let lastX = PAD_L;
  for (const s of summaries) {
    const x = PAD_L + ((s.overNumber + 1) / maxOvers) * innerW;
    const y = baseline - (accessor(s) / maxValue) * INNER_H;
    pts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
    lastX = x;
  }
  pts.push(`L ${lastX.toFixed(1)} ${baseline} Z`);
  return pts.join(' ');
}

function phaseRuns(summaries: ScorecardOverSummary[], startOver: number, endOver: number): number {
  return summaries
    .filter((s) => s.overNumber >= startOver && s.overNumber <= endOver)
    .reduce((sum, s) => sum + s.runs, 0);
}

function getOverTicks(maxOvers: number, innerW: number): number[] {
  if (maxOvers <= 1) return [1];
  const minLabelSpacing = innerW < 380 ? 54 : 48;
  const maxLabels = Math.max(2, Math.floor(innerW / minLabelSpacing));
  const step = Math.max(1, Math.ceil(maxOvers / maxLabels));
  const ticks: number[] = [];
  for (let ov = 1; ov <= maxOvers; ov += step) {
    ticks.push(ov);
  }
  if (ticks[ticks.length - 1] !== maxOvers) {
    ticks.push(maxOvers);
  }
  return ticks;
}

/**
 * Broadcast-grade, ResizeObserver-driven Match Analytics & Replay Scrubber.
 * Draws SVGs at true pixel dimensions with crisp 12px labels, legends on every chart,
 * and accessible hover/touch/keyboard tooltips.
 */
export function MatchAnalyticsPanel({ innings, currentInningsNumber }: MatchAnalyticsPanelProps) {
  const [mode, setMode] = useState<ChartMode>('worm');
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [replayOver, setReplayOver] = useState<number | null>(null);
  const [activeTooltip, setActiveTooltip] = useState<{
    series: string;
    over: ScorecardOverSummary;
  } | null>(null);

  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(640);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;

    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setChartWidth(Math.max(280, next));
    };

    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const inn1 = innings.find((i) => i.inningsNumber === 1);
  const inn2 = innings.find((i) => i.inningsNumber === 2);
  const activeInn =
    innings.find((i) => i.inningsNumber === currentInningsNumber) ?? inn2 ?? inn1 ?? null;

  const s1All = inn1?.overSummaries ?? [];
  const s2All = inn2?.overSummaries ?? [];
  const activeAll = activeInn?.overSummaries ?? [];

  if (s1All.length === 0 && s2All.length === 0) {
    return null;
  }

  const latestOverIdx = activeAll.length > 0 ? activeAll[activeAll.length - 1]!.overNumber : 0;
  const isReplaying = replayOver !== null && replayOver < latestOverIdx;
  const effectiveCap = isReplaying ? replayOver : latestOverIdx;
  const newerOvers = isReplaying ? Math.max(0, latestOverIdx - effectiveCap) : 0;

  const activeSummaries = activeAll.filter((s) => s.overNumber <= effectiveCap);
  const s1 = activeInn?.inningsNumber === 1 ? activeSummaries : s1All;
  const s2 = activeInn?.inningsNumber === 2 ? activeSummaries : s2All;

  const filteredSummaries = activeSummaries.filter((s) => {
    if (filter === 'wickets') return s.wickets > 0;
    if (filter === 'boundaries') return (s.boundaries ?? 0) > 0;
    if (filter === 'extras') return (s.extras ?? 0) > 0;
    return true;
  });

  const maxOvers = Math.max(
    1,
    ...s1All.map((s) => s.overNumber + 1),
    ...s2All.map((s) => s.overNumber + 1),
  );
  const maxCumRuns = Math.max(
    10,
    ...s1All.map((s) => s.cumulativeRuns),
    ...s2All.map((s) => s.cumulativeRuns),
  );
  const maxOverRuns = Math.max(6, ...activeAll.map((s) => s.runs));
  const maxMomentum = Math.max(12, ...activeAll.map((s) => s.momentumRuns ?? s.runs));
  const peakOver =
    activeSummaries.length > 0
      ? activeSummaries.reduce((best, cur) => (cur.runs > best.runs ? cur : best))
      : null;

  const svgW = chartWidth;
  const innerW = Math.max(160, svgW - PAD_L - PAD_R);
  const overTicks = getOverTicks(maxOvers, innerW);
  const yTicks = [0, Math.round(maxCumRuns / 2), maxCumRuns];
  const momTicks = [0, Math.round(maxMomentum / 2), maxMomentum];
  const barYticks = [0, Math.round(maxOverRuns / 2), maxOverRuns];
  const barWidth = Math.max(8, Math.min(34, innerW / maxOvers - 4));

  const xForOver = (overNum: number) => PAD_L + ((overNum + 1) / maxOvers) * innerW;

  return (
    <section
      id="section-analytics"
      aria-labelledby="analytics-heading"
      className="scroll-mt-24 rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-4 shadow-[var(--kb-shadow-sm)] sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kb-border)] pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--kb-blue-soft)] text-[var(--kb-blue)]">
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 id="analytics-heading" className="text-base font-bold text-[var(--kb-text)]">
              {mode === 'worm'
                ? 'Cumulative Runs (Worm)'
                : mode === 'manhattan'
                  ? `Runs per Over — I${activeInn?.inningsNumber ?? 1}`
                  : mode === 'momentum'
                    ? 'Momentum (Rolling 12 Legal Balls)'
                    : `Over-by-Over Timeline — I${activeInn?.inningsNumber ?? 1}`}
            </h2>
            <p className="text-xs text-[var(--kb-text-muted)]">
              Match analytics &amp; historical replay scrubber
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Analytics view"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[var(--kb-surface-muted)] p-1"
        >
          {(
            [
              { id: 'worm', label: 'Worm', Icon: TrendingUp },
              { id: 'manhattan', label: 'Manhattan', Icon: BarChart3 },
              { id: 'momentum', label: 'Momentum', Icon: Zap },
              { id: 'table', label: 'Table', Icon: Table2 },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => {
                setMode(id);
                setActiveTooltip(null);
              }}
              className={`kb-press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                mode === id
                  ? 'bg-[var(--kb-accent)] text-[#080D16] shadow-xs'
                  : 'text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Explicit Replay Mode Banner */}
      {isReplaying && (
        <div
          role="status"
          className="kb-animate-enter mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--kb-warning-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--kb-warning)]"
        >
          <span className="flex items-center gap-2">
            <History className="h-4 w-4 shrink-0" aria-hidden="true" />
            REPLAY MODE — Viewing through Over {effectiveCap + 1} (live stream still updating)
          </span>
          <button
            type="button"
            onClick={() => setReplayOver(null)}
            className="kb-press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--kb-accent)] px-3 py-1 text-xs font-bold text-[#080D16]"
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Jump to live (+{newerOvers} ov)
          </button>
        </div>
      )}

      {/* Keyboard-operable Over Scrubber + Active Tooltip Readout */}
      {activeAll.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--kb-surface-elevated)]/70 px-3.5 py-2.5 text-xs">
          <label
            htmlFor="over-replay-scrubber"
            className="kb-num shrink-0 font-bold text-[var(--kb-text-secondary)]"
          >
            Over {effectiveCap + 1} / {latestOverIdx + 1}
          </label>
          <input
            id="over-replay-scrubber"
            type="range"
            min={0}
            max={latestOverIdx}
            step={1}
            value={effectiveCap}
            onChange={(e) => {
              const v = Number(e.target.value);
              setReplayOver(v >= latestOverIdx ? null : v);
            }}
            className="h-2 flex-1 cursor-pointer accent-[var(--kb-accent)]"
          />
        </div>
      )}

      {/* Accessible Interactive Readout (works by hover, touch, and keyboard focus) */}
      {mode !== 'table' && (
        <div
          aria-live="polite"
          className="mt-3 flex min-h-[32px] flex-wrap items-center justify-between gap-2 text-xs"
        >
          {/* Legends on EVERY chart */}
          <div className="flex flex-wrap items-center gap-4 font-medium text-[var(--kb-text-muted)]">
            {mode === 'worm' && (
              <>
                {inn1 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-4 rounded-full bg-[var(--kb-four)]" aria-hidden="true" />
                    I1 · {inn1.battingTeam.shortCode}
                  </span>
                )}
                {inn2 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-4 rounded-full bg-[var(--kb-accent)]"
                      aria-hidden="true"
                    />
                    I2 · {inn2.battingTeam.shortCode}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-[var(--kb-wicket)]"
                    aria-hidden="true"
                  />
                  Wicket
                </span>
              </>
            )}
            {mode === 'manhattan' && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded bg-[var(--kb-accent)]" aria-hidden="true" />
                  Standard over
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded bg-[var(--kb-six)]" aria-hidden="true" />
                  12+ runs
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-[var(--kb-wicket)]"
                    aria-hidden="true"
                  />
                  Wicket
                </span>
              </>
            )}
            {mode === 'momentum' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-4 rounded-full bg-[var(--kb-accent)]" aria-hidden="true" />
                Rolling 12 legal balls
              </span>
            )}
          </div>

          {activeTooltip ? (
            <span className="kb-num rounded-md bg-[var(--kb-surface-elevated)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--kb-text)]">
              {activeTooltip.series} Ov {activeTooltip.over.overNumber + 1}:{' '}
              {mode === 'worm'
                ? `${activeTooltip.over.cumulativeRuns} total (${activeTooltip.over.runs}r, ${activeTooltip.over.wickets}w)`
                : mode === 'momentum'
                  ? `${activeTooltip.over.momentumRuns ?? activeTooltip.over.runs} runs (12b)`
                  : `${activeTooltip.over.runs}r · ${activeTooltip.over.wickets}w · RR ${activeTooltip.over.runRate.toFixed(2)}`}
            </span>
          ) : (
            <span className="text-xs text-[var(--kb-text-muted)]">
              Hover, tap, or focus a point for over details
            </span>
          )}
        </div>
      )}

      {/* Chart Container measured by ResizeObserver */}
      <div ref={chartContainerRef} className="mt-2 w-full">
        {mode === 'table' ? (
          <div>
            <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter overs">
              {(['all', 'wickets', 'boundaries', 'extras'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`kb-press min-h-[36px] rounded-lg border px-3 py-1 text-xs font-semibold capitalize ${
                    filter === f
                      ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                      : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto rounded-xl border border-[var(--kb-border)]">
              <table className="w-full max-w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] text-xs font-semibold text-[var(--kb-text-muted)]">
                    <th
                      scope="col"
                      className="sticky left-0 z-10 bg-[var(--kb-surface-elevated)] px-3 py-2.5"
                    >
                      Over
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-right">
                      Runs
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-right">
                      Cum
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-right text-[var(--kb-wicket)]">
                      W
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 text-right">
                      RR
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right text-[var(--kb-accent)]">
                      Mom (12b)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSummaries.map((s) => (
                    <tr
                      key={`row-${s.overNumber}`}
                      className="border-b border-[var(--kb-border)]/70 last:border-b-0 hover:bg-[var(--kb-surface-muted)]/50"
                    >
                      <td className="kb-num sticky left-0 z-10 bg-[var(--kb-surface)] px-3 py-2 font-mono font-bold text-[var(--kb-text)]">
                        {s.overNumber + 1}
                      </td>
                      <td className="kb-num px-2.5 py-2 text-right font-mono font-semibold text-[var(--kb-text)]">
                        {s.runs}
                      </td>
                      <td className="kb-num px-2.5 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                        {s.cumulativeRuns}
                      </td>
                      <td className="kb-num px-2.5 py-2 text-right font-mono font-bold text-[var(--kb-wicket)]">
                        {s.wickets}
                      </td>
                      <td className="kb-num px-2.5 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                        {s.runRate.toFixed(2)}
                      </td>
                      <td className="kb-num px-3 py-2 text-right font-mono font-bold text-[var(--kb-accent)]">
                        {s.momentumRuns ?? s.runs}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : mode === 'worm' ? (
          <svg
            width={svgW}
            height={CHART_HEIGHT}
            viewBox={`0 0 ${svgW} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Worm chart comparing cumulative runs over overs"
            className="block w-full overflow-visible"
          >
            <defs>
              <linearGradient id="kb-worm-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--kb-accent)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--kb-accent)" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            {yTicks.map((t) => {
              const y = PAD_T + INNER_H - (t / maxCumRuns) * INNER_H;
              return (
                <g key={t}>
                  <line
                    x1={PAD_L}
                    x2={svgW - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="var(--kb-border)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={PAD_L - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="12"
                    fill="var(--kb-text-muted)"
                  >
                    {t}
                  </text>
                </g>
              );
            })}
            {overTicks.map((ov) => (
              <text
                key={`x-${ov}`}
                x={xForOver(ov - 1)}
                y={CHART_HEIGHT - 10}
                textAnchor="middle"
                fontSize="12"
                fill="var(--kb-text-muted)"
              >
                {ov}
              </text>
            ))}
            {s1.length > 0 && (
              <>
                <polyline
                  fill="none"
                  stroke="var(--kb-four)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={buildPolyline(s1, maxOvers, maxCumRuns, innerW, (s) => s.cumulativeRuns)}
                />
                {s1.map((s) => {
                  const cx = xForOver(s.overNumber);
                  const cy = PAD_T + INNER_H - (s.cumulativeRuns / maxCumRuns) * INNER_H;
                  return (
                    <circle
                      key={`w1-${s.overNumber}`}
                      cx={cx}
                      cy={cy}
                      r={s.wickets > 0 ? 5 : 4}
                      fill={s.wickets > 0 ? 'var(--kb-wicket)' : 'transparent'}
                      stroke={s.wickets > 0 ? 'var(--kb-surface)' : 'transparent'}
                      strokeWidth="1.5"
                      tabIndex={0}
                      role="button"
                      aria-label={`Innings 1 over ${s.overNumber + 1}: ${s.cumulativeRuns} runs, ${s.wickets} wickets`}
                      className="cursor-pointer outline-none focus:stroke-[var(--kb-text)]"
                      onMouseEnter={() => setActiveTooltip({ series: 'I1', over: s })}
                      onFocus={() => setActiveTooltip({ series: 'I1', over: s })}
                      onClick={() => setActiveTooltip({ series: 'I1', over: s })}
                    />
                  );
                })}
              </>
            )}
            {s2.length > 0 && (
              <>
                <path
                  d={buildAreaPath(s2, maxOvers, maxCumRuns, innerW, (s) => s.cumulativeRuns)}
                  fill="url(#kb-worm-fill)"
                />
                <polyline
                  fill="none"
                  stroke="var(--kb-accent)"
                  strokeWidth="2.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={buildPolyline(s2, maxOvers, maxCumRuns, innerW, (s) => s.cumulativeRuns)}
                />
                {s2.map((s) => {
                  const cx = xForOver(s.overNumber);
                  const cy = PAD_T + INNER_H - (s.cumulativeRuns / maxCumRuns) * INNER_H;
                  return (
                    <circle
                      key={`w2-${s.overNumber}`}
                      cx={cx}
                      cy={cy}
                      r={s.wickets > 0 ? 5 : 4}
                      fill={s.wickets > 0 ? 'var(--kb-wicket)' : 'transparent'}
                      stroke={s.wickets > 0 ? 'var(--kb-surface)' : 'transparent'}
                      strokeWidth="1.5"
                      tabIndex={0}
                      role="button"
                      aria-label={`Innings 2 over ${s.overNumber + 1}: ${s.cumulativeRuns} runs, ${s.wickets} wickets`}
                      className="cursor-pointer outline-none focus:stroke-[var(--kb-text)]"
                      onMouseEnter={() => setActiveTooltip({ series: 'I2', over: s })}
                      onFocus={() => setActiveTooltip({ series: 'I2', over: s })}
                      onClick={() => setActiveTooltip({ series: 'I2', over: s })}
                    />
                  );
                })}
              </>
            )}
          </svg>
        ) : mode === 'momentum' ? (
          <div>
            <svg
              width={svgW}
              height={CHART_HEIGHT}
              viewBox={`0 0 ${svgW} ${CHART_HEIGHT}`}
              role="img"
              aria-label="Momentum chart showing rolling 12 legal ball runs"
              className="block w-full overflow-visible"
            >
              <defs>
                <linearGradient id="kb-mom-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--kb-four)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--kb-accent)" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {momTicks.map((t) => {
                const y = PAD_T + INNER_H - (t / maxMomentum) * INNER_H;
                return (
                  <g key={t}>
                    <line
                      x1={PAD_L}
                      x2={svgW - PAD_R}
                      y1={y}
                      y2={y}
                      stroke="var(--kb-border)"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={PAD_L - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="12"
                      fill="var(--kb-text-muted)"
                    >
                      {t}
                    </text>
                  </g>
                );
              })}
              {overTicks.map((ov) => (
                <text
                  key={`mx-${ov}`}
                  x={xForOver(ov - 1)}
                  y={CHART_HEIGHT - 10}
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--kb-text-muted)"
                >
                  {ov}
                </text>
              ))}
              <path
                d={buildAreaPath(
                  activeSummaries,
                  maxOvers,
                  maxMomentum,
                  innerW,
                  (s) => s.momentumRuns ?? s.runs,
                )}
                fill="url(#kb-mom-fill)"
              />
              <polyline
                fill="none"
                stroke="var(--kb-accent)"
                strokeWidth="2.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={buildPolyline(
                  activeSummaries,
                  maxOvers,
                  maxMomentum,
                  innerW,
                  (s) => s.momentumRuns ?? s.runs,
                )}
              />
              {activeSummaries.map((s) => {
                const val = s.momentumRuns ?? s.runs;
                const cx = xForOver(s.overNumber);
                const cy = PAD_T + INNER_H - (val / maxMomentum) * INNER_H;
                const isActive = activeTooltip?.over.overNumber === s.overNumber;
                return (
                  <circle
                    key={`mp-${s.overNumber}`}
                    cx={cx}
                    cy={cy}
                    r={isActive ? 5.5 : 3.5}
                    fill={isActive ? 'var(--kb-text)' : 'var(--kb-accent)'}
                    stroke="var(--kb-surface)"
                    strokeWidth="1.5"
                    tabIndex={0}
                    role="button"
                    aria-label={`Over ${s.overNumber + 1}: ${val} rolling 12-ball runs`}
                    className="cursor-pointer outline-none"
                    onMouseEnter={() =>
                      setActiveTooltip({ series: `I${activeInn?.inningsNumber ?? 1}`, over: s })
                    }
                    onFocus={() =>
                      setActiveTooltip({ series: `I${activeInn?.inningsNumber ?? 1}`, over: s })
                    }
                    onClick={() =>
                      setActiveTooltip({ series: `I${activeInn?.inningsNumber ?? 1}`, over: s })
                    }
                  />
                );
              })}
            </svg>
            <p className="mt-1.5 text-xs text-[var(--kb-text-muted)]">
              Rolling 12-legal-ball window (including intervening wides, no-balls, byes, and
              leg-byes).
            </p>
          </div>
        ) : (
          <svg
            width={svgW}
            height={CHART_HEIGHT}
            viewBox={`0 0 ${svgW} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Manhattan bar chart of runs per over"
            className="block w-full overflow-visible"
          >
            {barYticks.map((t) => {
              const y = PAD_T + INNER_H - (t / maxOverRuns) * INNER_H;
              return (
                <g key={t}>
                  <line
                    x1={PAD_L}
                    x2={svgW - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="var(--kb-border)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={PAD_L - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="12"
                    fill="var(--kb-text-muted)"
                  >
                    {t}
                  </text>
                </g>
              );
            })}
            {overTicks.map((ov) => {
              const slot = innerW / maxOvers;
              const cx = PAD_L + (ov - 1) * slot + slot / 2;
              return (
                <text
                  key={`bx-${ov}`}
                  x={cx}
                  y={CHART_HEIGHT - 10}
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--kb-text-muted)"
                >
                  {ov}
                </text>
              );
            })}
            {activeSummaries.map((s) => {
              const slot = innerW / maxOvers;
              const x = PAD_L + s.overNumber * slot + (slot - barWidth) / 2;
              const barH = Math.max(4, (s.runs / maxOverRuns) * INNER_H);
              const y = PAD_T + INNER_H - barH;
              const isSelected = activeTooltip?.over.overNumber === s.overNumber;
              return (
                <g
                  key={`b-${s.overNumber}`}
                  tabIndex={0}
                  role="button"
                  aria-label={`Over ${s.overNumber + 1}: ${s.runs} runs, ${s.wickets} wickets`}
                  onMouseEnter={() =>
                    setActiveTooltip({ series: `I${activeInn?.inningsNumber ?? 1}`, over: s })
                  }
                  onFocus={() =>
                    setActiveTooltip({ series: `I${activeInn?.inningsNumber ?? 1}`, over: s })
                  }
                  onClick={() =>
                    setActiveTooltip({ series: `I${activeInn?.inningsNumber ?? 1}`, over: s })
                  }
                  className="cursor-pointer outline-none"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barH}
                    rx="4"
                    fill={
                      isSelected
                        ? 'var(--kb-text)'
                        : s.runs >= 12
                          ? 'var(--kb-six)'
                          : 'var(--kb-accent)'
                    }
                    className="transition-opacity hover:opacity-85"
                  />
                  {s.wickets > 0 && (
                    <circle
                      cx={x + barWidth / 2}
                      cy={Math.max(10, y - 7)}
                      r="4.5"
                      fill="var(--kb-wicket)"
                      stroke="var(--kb-surface)"
                      strokeWidth="1.5"
                    />
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {/* Phase Breakdown Strip */}
      <dl className="mt-5 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
        <div className="rounded-xl bg-[var(--kb-surface-elevated)]/70 px-3 py-2.5">
          <dt className="text-xs font-semibold text-[var(--kb-text-muted)]">Powerplay (1–6)</dt>
          <dd className="kb-num mt-0.5 font-mono text-sm font-extrabold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 0, 5)} runs
          </dd>
        </div>
        <div className="rounded-xl bg-[var(--kb-surface-elevated)]/70 px-3 py-2.5">
          <dt className="text-xs font-semibold text-[var(--kb-text-muted)]">Middle (7–15)</dt>
          <dd className="kb-num mt-0.5 font-mono text-sm font-extrabold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 6, 14)} runs
          </dd>
        </div>
        <div className="rounded-xl bg-[var(--kb-surface-elevated)]/70 px-3 py-2.5">
          <dt className="text-xs font-semibold text-[var(--kb-text-muted)]">Death (16–20)</dt>
          <dd className="kb-num mt-0.5 font-mono text-sm font-extrabold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 15, 19)} runs
          </dd>
        </div>
        <div className="rounded-xl bg-[var(--kb-six-soft)] px-3 py-2.5">
          <dt className="text-xs font-semibold text-[var(--kb-six)]">Peak Over</dt>
          <dd className="kb-num mt-0.5 font-mono text-sm font-extrabold text-[var(--kb-text)]">
            {peakOver ? `Ov ${peakOver.overNumber + 1} (${peakOver.runs}r)` : '—'}
          </dd>
        </div>
      </dl>
    </section>
  );
}
