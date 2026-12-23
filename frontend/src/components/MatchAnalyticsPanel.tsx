import { useEffect, useRef, useState } from 'react';
import { History, Radio } from 'lucide-react';
import type { ScorecardInnings, ScorecardOverSummary } from '@krikbuzz/shared';

interface MatchAnalyticsPanelProps {
  innings: ScorecardInnings[];
  currentInningsNumber: number;
  compact?: boolean;
}

type ChartMode = 'manhattan' | 'worm' | 'momentum' | 'table';
type TimelineFilter = 'all' | 'wickets' | 'boundaries' | 'extras';

const CHART_HEIGHT = 210;
const PAD_L = 36;
const PAD_R = 14;
const PAD_T = 16;
const PAD_B = 28;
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
  const minLabelSpacing = innerW < 340 ? 52 : 44;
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
 * Run flow & Match Analytics panel styled after Krikbuzz-Motion.html and reference.png:
 * Warm orange (#FF901F) rounded histogram bars with neutral track capsules,
 * green (#00864E) cumulative worm line with soft mint area and coral wicket dots,
 * animated segmented pill toggle, momentum rolling view, over table, and replay scrubber.
 */
export function MatchAnalyticsPanel({ innings, currentInningsNumber }: MatchAnalyticsPanelProps) {
  const [mode, setMode] = useState<ChartMode>('manhattan');
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [replayOver, setReplayOver] = useState<number | null>(null);
  const [activeTooltip, setActiveTooltip] = useState<{
    series: string;
    over: ScorecardOverSummary;
  } | null>(null);

  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(520);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;

    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setChartWidth(Math.max(240, next));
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
    return (
      <article
        id="section-analytics"
        aria-labelledby="analytics-heading"
        className="kb-card kb-animate-enter flex h-full flex-col justify-between gap-3 scroll-mt-24 p-6"
        style={{ animationDelay: '135ms' }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="analytics-heading"
            className="text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)]"
          >
            Run flow
          </h2>
          <span className="rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-muted)]">
            Waiting
          </span>
        </div>
        <p className="py-6 text-[12px] text-[var(--kb-text-muted)]">
          Runs per over and cumulative worm charts appear after the first over is recorded.
        </p>
      </article>
    );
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
  const maxOverRuns = Math.max(8, ...activeAll.map((s) => s.runs));
  const maxMomentum = Math.max(12, ...activeAll.map((s) => s.momentumRuns ?? s.runs));
  const lastSummary = activeSummaries[activeSummaries.length - 1] ?? null;

  const svgW = chartWidth;
  const innerW = Math.max(140, svgW - PAD_L - PAD_R);
  const overTicks = getOverTicks(maxOvers, innerW);
  const yTicks = [0, Math.round(maxCumRuns / 2), maxCumRuns];
  const momTicks = [0, Math.round(maxMomentum / 2), maxMomentum];
  const barYticks = [0, Math.round(maxOverRuns / 2), maxOverRuns];
  const slot = innerW / maxOvers;
  const barWidth = Math.max(8, Math.min(18, slot * 0.56));

  const xForOver = (overNum: number) => PAD_L + ((overNum + 1) / maxOvers) * innerW;

  const headlineNumber =
    mode === 'worm'
      ? (lastSummary?.cumulativeRuns ?? 0)
      : mode === 'momentum'
        ? (lastSummary?.momentumRuns ?? lastSummary?.runs ?? 0)
        : (lastSummary?.runs ?? 0);

  const headlineUnit =
    mode === 'worm'
      ? 'runs so far'
      : mode === 'momentum'
        ? 'rolling 12 balls'
        : isReplaying
          ? `runs in over ${effectiveCap + 1}`
          : 'runs latest over';

  return (
    <article
      id="section-analytics"
      aria-labelledby="analytics-heading"
      className="kb-card kb-animate-enter flex scroll-mt-24 flex-col p-6"
      style={{ animationDelay: '135ms' }}
    >
      {/* Header + Segmented Pill Control */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2
          id="analytics-heading"
          className="text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)]"
        >
          Run flow
        </h2>

        <div
          role="tablist"
          aria-label="Analytics view"
          className="inline-flex items-center gap-0.5 rounded-full bg-[var(--kb-surface-elevated)] p-[3px]"
        >
          {(
            [
              { id: 'manhattan', label: 'Overs' },
              { id: 'worm', label: 'Total' },
              { id: 'momentum', label: 'Mom.' },
              { id: 'table', label: 'Table' },
            ] as const
          ).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => {
                setMode(id);
                setActiveTooltip(null);
              }}
              className={`kb-press rounded-full px-3 py-1.5 text-[11px] font-bold transition-all ${
                mode === id
                  ? 'bg-[var(--kb-surface)] text-[var(--kb-text)] shadow-[0_1px_4px_rgba(0,0,0,0.12)]'
                  : 'text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Focal Stat */}
      <div className="mt-3 mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <b className="kb-num text-[32px] leading-[1.1] font-bold tracking-[-0.055em] text-[var(--kb-text)]">
            {headlineNumber}
          </b>
          <small className="text-[12px] text-[var(--kb-text-muted)]">{headlineUnit}</small>
        </div>

        {activeTooltip && mode !== 'table' && (
          <span className="kb-num rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text)]">
            {activeTooltip.series} Ov {activeTooltip.over.overNumber + 1}:{' '}
            {mode === 'worm'
              ? `${activeTooltip.over.cumulativeRuns} total`
              : mode === 'momentum'
                ? `${activeTooltip.over.momentumRuns ?? activeTooltip.over.runs}r`
                : `${activeTooltip.over.runs}r · ${activeTooltip.over.wickets}w`}
          </span>
        )}
      </div>

      {/* Explicit Replay Banner */}
      {isReplaying && (
        <div
          role="status"
          className="kb-animate-enter mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-[var(--kb-warning-soft)] px-3 py-2 text-[12px] font-semibold text-[var(--kb-warning)]"
        >
          <span className="flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Replay · Over {effectiveCap + 1}
          </span>
          <button
            type="button"
            onClick={() => setReplayOver(null)}
            className="kb-press inline-flex items-center gap-1 rounded-full bg-[var(--kb-accent)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-accent-ink)]"
          >
            <Radio className="h-3 w-3" aria-hidden="true" />
            Live (+{newerOvers})
          </button>
        </div>
      )}

      {/* Chart */}
      <div ref={chartContainerRef} key={mode} className="kb-animate-tab mt-2 w-full flex-1">
        {mode === 'table' ? (
          <div>
            <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Filter overs">
              {(['all', 'wickets', 'boundaries', 'extras'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`kb-press rounded-full px-3 py-1 text-[11px] font-bold capitalize ${
                    filter === f
                      ? 'bg-[var(--kb-text)] text-[var(--kb-surface)]'
                      : 'bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="max-h-[210px] overflow-x-auto overflow-y-auto kb-scroll rounded-[14px]">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--kb-border)] text-[11px] font-bold text-[var(--kb-text-muted)]">
                    <th scope="col" className="px-2 py-2">
                      Ov
                    </th>
                    <th scope="col" className="px-2 py-2 text-right">
                      Runs
                    </th>
                    <th scope="col" className="px-2 py-2 text-right">
                      Total
                    </th>
                    <th scope="col" className="px-2 py-2 text-right">
                      W
                    </th>
                    <th scope="col" className="px-2 py-2 text-right">
                      RR
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--kb-border)]">
                  {filteredSummaries.map((s) => (
                    <tr key={`row-${s.overNumber}`}>
                      <td className="kb-num px-2 py-1.5 font-bold text-[var(--kb-text)]">
                        {s.overNumber + 1}
                      </td>
                      <td className="kb-num px-2 py-1.5 text-right font-bold text-[var(--kb-text)]">
                        {s.runs}
                      </td>
                      <td className="kb-num px-2 py-1.5 text-right text-[var(--kb-text-muted)]">
                        {s.cumulativeRuns}
                      </td>
                      <td className="kb-num px-2 py-1.5 text-right font-bold text-[var(--kb-wicket-text)]">
                        {s.wickets}
                      </td>
                      <td className="kb-num px-2 py-1.5 text-right text-[var(--kb-text-muted)]">
                        {s.runRate.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : mode === 'manhattan' ? (
          <svg
            width={svgW}
            height={CHART_HEIGHT}
            viewBox={`0 0 ${svgW} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Runs per over rounded bar chart"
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
                    fontSize="11"
                    fill="var(--kb-text-muted)"
                  >
                    {t}
                  </text>
                </g>
              );
            })}
            {overTicks.map((ov) => {
              const cx = PAD_L + (ov - 1) * slot + slot / 2;
              return (
                <text
                  key={`bx-${ov}`}
                  x={cx}
                  y={CHART_HEIGHT - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill="var(--kb-text-muted)"
                >
                  {ov === 1 ? 'Ov 1' : ov}
                </text>
              );
            })}
            {activeSummaries.map((s) => {
              const x = PAD_L + s.overNumber * slot + (slot - barWidth) / 2;
              const barH = Math.max(6, (s.runs / maxOverRuns) * INNER_H);
              const y = PAD_T + INNER_H - barH;
              const isLatest = s.overNumber === effectiveCap;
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
                  {/* Warm rounded capsule track */}
                  <rect
                    x={x}
                    y={PAD_T}
                    width={barWidth}
                    height={INNER_H}
                    rx={barWidth / 2}
                    fill="var(--kb-surface-elevated)"
                  />
                  {/* Orange bar (dark graphite for latest over) */}
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barH}
                    rx={barWidth / 2}
                    fill={isSelected || isLatest ? 'var(--kb-text)' : 'var(--kb-orange)'}
                    className="transition-opacity hover:opacity-85"
                  />
                  {s.wickets > 0 && (
                    <circle
                      cx={x + barWidth / 2}
                      cy={Math.max(6, y - 7)}
                      r="4"
                      fill="var(--kb-wicket)"
                      stroke="var(--kb-surface)"
                      strokeWidth="1.5"
                    />
                  )}
                </g>
              );
            })}
          </svg>
        ) : mode === 'worm' ? (
          <svg
            width={svgW}
            height={CHART_HEIGHT}
            viewBox={`0 0 ${svgW} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Cumulative runs worm chart"
            className="block w-full overflow-visible"
          >
            <defs>
              <linearGradient id="kb-worm-mint" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--kb-accent)" stopOpacity="0.26" />
                <stop offset="100%" stopColor="var(--kb-accent)" stopOpacity="0.02" />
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
                    fontSize="11"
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
                y={CHART_HEIGHT - 8}
                textAnchor="middle"
                fontSize="11"
                fill="var(--kb-text-muted)"
              >
                {ov === 1 ? 'Ov 1' : ov}
              </text>
            ))}
            {s1.length > 0 && (
              <>
                {s2.length === 0 && (
                  <path
                    d={buildAreaPath(s1, maxOvers, maxCumRuns, innerW, (s) => s.cumulativeRuns)}
                    fill="url(#kb-worm-mint)"
                  />
                )}
                <polyline
                  fill="none"
                  stroke={s2.length > 0 ? 'var(--kb-blue)' : 'var(--kb-accent)'}
                  strokeWidth="2.6"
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
                      r={s.wickets > 0 ? 4.5 : 3.5}
                      fill={s.wickets > 0 ? 'var(--kb-wicket)' : 'transparent'}
                      stroke={s.wickets > 0 ? 'var(--kb-surface)' : 'transparent'}
                      strokeWidth="1.5"
                      tabIndex={0}
                      role="button"
                      aria-label={`Innings 1 over ${s.overNumber + 1}: ${s.cumulativeRuns} runs, ${s.wickets} wickets`}
                      className="cursor-pointer outline-none"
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
                  fill="url(#kb-worm-mint)"
                />
                <polyline
                  fill="none"
                  stroke="var(--kb-accent)"
                  strokeWidth="2.6"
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
                      r={s.wickets > 0 ? 4.5 : 3.5}
                      fill={s.wickets > 0 ? 'var(--kb-wicket)' : 'transparent'}
                      stroke={s.wickets > 0 ? 'var(--kb-surface)' : 'transparent'}
                      strokeWidth="1.5"
                      tabIndex={0}
                      role="button"
                      aria-label={`Innings 2 over ${s.overNumber + 1}: ${s.cumulativeRuns} runs, ${s.wickets} wickets`}
                      className="cursor-pointer outline-none"
                      onMouseEnter={() => setActiveTooltip({ series: 'I2', over: s })}
                      onFocus={() => setActiveTooltip({ series: 'I2', over: s })}
                      onClick={() => setActiveTooltip({ series: 'I2', over: s })}
                    />
                  );
                })}
              </>
            )}
          </svg>
        ) : (
          <svg
            width={svgW}
            height={CHART_HEIGHT}
            viewBox={`0 0 ${svgW} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Momentum rolling 12 legal balls chart"
            className="block w-full overflow-visible"
          >
            <defs>
              <linearGradient id="kb-mom-mint" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--kb-accent)" stopOpacity="0.24" />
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
                    fontSize="11"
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
                y={CHART_HEIGHT - 8}
                textAnchor="middle"
                fontSize="11"
                fill="var(--kb-text-muted)"
              >
                {ov === 1 ? 'Ov 1' : ov}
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
              fill="url(#kb-mom-mint)"
            />
            <polyline
              fill="none"
              stroke="var(--kb-accent)"
              strokeWidth="2.6"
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
          </svg>
        )}
      </div>

      {/* Compact Replay Scrubber */}
      {activeAll.length > 1 && (
        <div className="mt-2.5 flex items-center gap-3 rounded-[12px] bg-[var(--kb-surface-elevated)] px-3 py-2 text-[11px]">
          <label
            htmlFor="over-replay-scrubber"
            className="kb-num shrink-0 font-bold text-[var(--kb-text-secondary)]"
          >
            Ov {effectiveCap + 1}/{latestOverIdx + 1}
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
            className="h-1.5 flex-1 cursor-pointer accent-[var(--kb-accent)]"
          />
        </div>
      )}

      {/* Quiet phase breakdown row */}
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--kb-border)] pt-3 text-[11px]">
        <div>
          <dt className="text-[var(--kb-text-muted)]">PP (1–6)</dt>
          <dd className="kb-num font-bold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 0, 5)} runs
          </dd>
        </div>
        <div>
          <dt className="text-[var(--kb-text-muted)]">Mid (7–15)</dt>
          <dd className="kb-num font-bold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 6, 14)} runs
          </dd>
        </div>
        <div>
          <dt className="text-[var(--kb-text-muted)]">Death (16–20)</dt>
          <dd className="kb-num font-bold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 15, 19)} runs
          </dd>
        </div>
      </dl>
    </article>
  );
}
