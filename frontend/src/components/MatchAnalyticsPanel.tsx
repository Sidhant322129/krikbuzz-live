import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  History,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ScorecardInnings, ScorecardOverSummary } from '@krikbuzz/shared';

interface MatchAnalyticsPanelProps {
  innings: ScorecardInnings[];
  currentInningsNumber: number;
  compact?: boolean;
  headerAction?: ReactNode;
}

type ChartMode = 'manhattan' | 'worm' | 'momentum' | 'table';
type TimelineFilter = 'all' | 'wickets' | 'boundaries' | 'extras';

const PAD_L = 34;
const PAD_R = 12;
const PAD_T = 14;
const PAD_B = 26;

function computeChartHeight(width: number, compact: boolean): number {
  if (width < 460) {
    // Mobile: ~4:3 proportion bounded cleanly
    return Math.round(Math.max(180, Math.min(220, width * 0.62)));
  }
  if (compact) {
    // Compact overview: ~2:1 plotting area, 180–240px desktop height
    return Math.round(Math.max(180, Math.min(230, width / 2.05)));
  }
  // Detailed analytics: balanced widescreen ratio without towering past the fold
  return Math.round(Math.max(240, Math.min(350, width / 2.35)));
}

function phaseRuns(summaries: ScorecardOverSummary[], startOver: number, endOver: number): number {
  return summaries
    .filter((s) => s.overNumber >= startOver && s.overNumber <= endOver)
    .reduce((sum, s) => sum + s.runs, 0);
}

function getOverTicks(maxOvers: number, innerW: number): number[] {
  if (maxOvers <= 1) return [1];
  const minLabelSpacing = innerW < 340 ? 52 : 46;
  const maxLabels = Math.max(2, Math.floor(innerW / minLabelSpacing));
  const step = Math.max(1, Math.ceil(maxOvers / maxLabels));
  const ticks: number[] = [];
  for (let ov = 1; ov <= maxOvers; ov += step) {
    ticks.push(ov);
  }
  const last = ticks[ticks.length - 1] ?? 1;
  if (last !== maxOvers) {
    if (maxOvers - last < Math.max(2, Math.ceil(step * 0.6)) && ticks.length > 1) {
      ticks[ticks.length - 1] = maxOvers;
    } else {
      ticks.push(maxOvers);
    }
  }
  return ticks;
}

/**
 * Run flow & Match Analytics panel styled after Krikbuzz-Motion.html and reference.png:
 * Warm orange (#FF901F) rounded histogram bars with neutral track capsules,
 * green (#00864E) cumulative worm line with soft mint area and coral wicket dots,
 * animated segmented pill toggle, momentum rolling view, over table, and replay scrubber.
 */
export function MatchAnalyticsPanel({
  innings,
  currentInningsNumber,
  compact = false,
  headerAction,
}: MatchAnalyticsPanelProps) {
  const [mode, setMode] = useState<ChartMode>('manhattan');
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [replayOver, setReplayOver] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2>(1);
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null);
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
  const latestOverIdx = activeAll.length > 0 ? activeAll[activeAll.length - 1]!.overNumber : 0;

  // Auto-advance historical replay strictly locally without mutating live match state.
  useEffect(() => {
    if (!replayPlaying || activeAll.length <= 1) return;
    const intervalMs = replaySpeed === 2 ? 550 : 1050;
    const id = window.setInterval(() => {
      setReplayOver((curr) => {
        const current = curr ?? 0;
        if (current >= latestOverIdx) {
          setReplayPlaying(false);
          return null;
        }
        return current + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [replayPlaying, replaySpeed, latestOverIdx, activeAll.length]);

  if (s1All.length === 0 && s2All.length === 0) {
    return (
      <article
        id="section-analytics"
        aria-labelledby="analytics-heading"
        className="kb-card kb-card-pad flex scroll-mt-24 flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="analytics-heading"
            className="text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
          >
            Run flow
          </h2>
          {headerAction ?? (
            <span className="rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-muted)]">
              Waiting
            </span>
          )}
        </div>
        <p className="py-4 text-[12px] text-[var(--kb-text-muted)]">
          Runs per over and cumulative worm charts appear after the first over is recorded.
        </p>
      </article>
    );
  }

  const isReplaying = replayOver !== null && replayOver < latestOverIdx;
  const effectiveCap = isReplaying ? replayOver : latestOverIdx;
  const newerOvers = isReplaying ? Math.max(0, latestOverIdx - effectiveCap) : 0;

  // Apply real data-range zoom domain (never CSS transform: scale).
  const [domainStart, domainEnd] = zoomRange
    ? [Math.max(0, zoomRange[0]), Math.min(effectiveCap, Math.max(zoomRange[0], zoomRange[1]))]
    : [0, effectiveCap];
  const isZoomed = zoomRange !== null && (domainStart > 0 || domainEnd < effectiveCap);

  const inDomain = (s: ScorecardOverSummary) =>
    s.overNumber >= domainStart && s.overNumber <= domainEnd;

  const activeSummaries = activeAll.filter((s) => s.overNumber <= effectiveCap && inDomain(s));
  const fullPhaseSummaries = activeAll.filter((s) => s.overNumber <= effectiveCap);
  const s1 = activeInn?.inningsNumber === 1 ? activeSummaries : s1All.filter(inDomain);
  const s2 = activeInn?.inningsNumber === 2 ? activeSummaries : s2All.filter(inDomain);

  const filteredSummaries = activeSummaries.filter((s) => {
    if (filter === 'wickets') return s.wickets > 0;
    if (filter === 'boundaries') return (s.boundaries ?? 0) > 0;
    if (filter === 'extras') return (s.extras ?? 0) > 0;
    return true;
  });

  const displaySpan = Math.max(1, domainEnd - domainStart + 1);
  const maxOvers = isZoomed
    ? displaySpan
    : Math.max(1, ...s1All.map((s) => s.overNumber + 1), ...s2All.map((s) => s.overNumber + 1));
  const maxCumRuns = Math.max(
    10,
    ...s1.map((s) => s.cumulativeRuns),
    ...s2.map((s) => s.cumulativeRuns),
  );
  const maxOverRuns = Math.max(8, ...activeSummaries.map((s) => s.runs));
  const maxMomentum = Math.max(12, ...activeSummaries.map((s) => s.momentumRuns ?? s.runs));
  const lastSummary = activeSummaries[activeSummaries.length - 1] ?? null;

  const svgW = chartWidth;
  const chartHeight = computeChartHeight(svgW, compact);
  const innerH = chartHeight - PAD_T - PAD_B;
  const innerW = Math.max(140, svgW - PAD_L - PAD_R);
  const overTicks = getOverTicks(maxOvers, innerW);
  const yTicks = [0, Math.round(maxCumRuns / 2), maxCumRuns];
  const momTicks = [0, Math.round(maxMomentum / 2), maxMomentum];
  const barYticks = [0, Math.round(maxOverRuns / 2), maxOverRuns];
  const slot = innerW / maxOvers;
  const barWidth = Math.max(7, Math.min(compact ? 20 : 28, slot * 0.58));

  const xForOver = (overNum: number) => PAD_L + ((overNum - domainStart + 1) / maxOvers) * innerW;

  const shiftPolyline = (
    list: ScorecardOverSummary[],
    maxVal: number,
    acc: (s: ScorecardOverSummary) => number,
  ) => {
    const pts: string[] = [`${PAD_L},${PAD_T + innerH}`];
    for (const s of list) {
      const x = xForOver(s.overNumber);
      const y = PAD_T + innerH - (acc(s) / maxVal) * innerH;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  };

  const shiftAreaPath = (
    list: ScorecardOverSummary[],
    maxVal: number,
    acc: (s: ScorecardOverSummary) => number,
  ) => {
    if (list.length === 0) return '';
    const baseline = PAD_T + innerH;
    const pts: string[] = [`M ${PAD_L} ${baseline}`];
    let lastX = PAD_L;
    for (const s of list) {
      const x = xForOver(s.overNumber);
      const y = baseline - (acc(s) / maxVal) * innerH;
      pts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
      lastX = x;
    }
    pts.push(`L ${lastX.toFixed(1)} ${baseline} Z`);
    return pts.join(' ');
  };

  const handleZoomIn = () => {
    const curStart = domainStart;
    const curEnd = domainEnd;
    if (curEnd - curStart <= 2) return;
    setZoomRange([curStart + 1, curEnd]);
  };

  const handleZoomOut = () => {
    if (!zoomRange) return;
    const nextStart = Math.max(0, zoomRange[0] - 2);
    const nextEnd = Math.min(effectiveCap, zoomRange[1] + 2);
    if (nextStart === 0 && nextEnd >= effectiveCap) {
      setZoomRange(null);
    } else {
      setZoomRange([nextStart, nextEnd]);
    }
  };

  const handleJumpKeyMoment = () => {
    const keyOver = [...activeAll]
      .filter((s) => s.wickets > 0 || s.runs >= 12)
      .sort((a, b) => b.overNumber - a.overNumber)[0];
    if (keyOver) {
      setReplayPlaying(false);
      setReplayOver(keyOver.overNumber);
    }
  };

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
      className="kb-card kb-card-pad flex scroll-mt-24 flex-col"
    >
      {/* Header + Action + Segmented Pill Control */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2
            id="analytics-heading"
            className="text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
          >
            Run flow
          </h2>
          {compact && (
            <span className="kb-num text-[12px] font-semibold text-[var(--kb-text-muted)]">
              <strong className="text-[var(--kb-text)]">{headlineNumber}</strong>{' '}
              {mode === 'worm' ? 'tot' : mode === 'momentum' ? '12b' : 'last ov'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!compact && (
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
          )}
          {headerAction}
        </div>
      </div>

      {/* Compact inline segmented switch + focal stat */}
      {compact ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Analytics view"
            className="inline-flex items-center gap-0.5 rounded-full bg-[var(--kb-surface-elevated)] p-[2px]"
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
                className={`kb-press rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  mode === id
                    ? 'bg-[var(--kb-surface)] text-[var(--kb-text)] shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                    : 'text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {activeTooltip && mode !== 'table' && (
            <span className="kb-num rounded-full bg-[var(--kb-surface-elevated)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--kb-text)]">
              Ov {activeTooltip.over.overNumber + 1}:{' '}
              {mode === 'worm'
                ? `${activeTooltip.over.cumulativeRuns}`
                : mode === 'momentum'
                  ? `${activeTooltip.over.momentumRuns ?? activeTooltip.over.runs}r`
                  : `${activeTooltip.over.runs}r · ${activeTooltip.over.wickets}w`}
            </span>
          )}
        </div>
      ) : (
        <div className="mt-2.5 mb-1 flex flex-wrap items-baseline justify-between gap-2">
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
      )}

      {/* Real Data-Range Zoom Controls (full page mode only) */}
      {!compact && activeAll.length > 3 && mode !== 'table' && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--kb-surface-elevated)] px-3 py-2 text-[11px]">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Over range presets"
          >
            {[
              { label: 'All', range: null as [number, number] | null },
              { label: 'PP 1–6', range: [0, 5] as [number, number] },
              { label: 'Mid 7–15', range: [6, 14] as [number, number] },
              { label: 'Death 16–20', range: [15, 19] as [number, number] },
            ].map((p) => {
              const active =
                p.range === null
                  ? !isZoomed
                  : zoomRange?.[0] === p.range[0] && zoomRange?.[1] === p.range[1];
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setZoomRange(p.range)}
                  className={`kb-press rounded-full px-2.5 py-1 font-bold transition-colors ${
                    active
                      ? 'bg-[var(--kb-text)] text-[var(--kb-surface)]'
                      : 'text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1">
            <span className="kb-num mr-1 font-semibold text-[var(--kb-text-muted)]">
              Ov {domainStart + 1}–{domainEnd + 1}
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              aria-label="Zoom in overs"
              disabled={domainEnd - domainStart <= 2}
              className="kb-press inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--kb-surface)] text-[var(--kb-text)] disabled:opacity-40"
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              aria-label="Zoom out overs"
              disabled={!isZoomed}
              className="kb-press inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--kb-surface)] text-[var(--kb-text)] disabled:opacity-40"
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {isZoomed && (
              <button
                type="button"
                onClick={() => setZoomRange(null)}
                aria-label="Reset zoom"
                className="kb-press inline-flex h-7 items-center gap-1 rounded-full bg-[var(--kb-surface)] px-2 font-bold text-[var(--kb-accent-text)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset
              </button>
            )}
          </div>
        </div>
      )}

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
            height={chartHeight}
            viewBox={`0 0 ${svgW} ${chartHeight}`}
            role="img"
            aria-label="Runs per over rounded bar chart"
            className="block w-full overflow-visible"
          >
            {barYticks.map((t) => {
              const y = PAD_T + innerH - (t / maxOverRuns) * innerH;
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
              const displayOv = domainStart + ov;
              const cx = PAD_L + (ov - 1) * slot + slot / 2;
              return (
                <text
                  key={`bx-${ov}`}
                  x={cx}
                  y={chartHeight - 7}
                  textAnchor="middle"
                  fontSize="11"
                  fill="var(--kb-text-muted)"
                >
                  {ov === 1 ? `Ov ${displayOv}` : displayOv}
                </text>
              );
            })}
            {/* Subtle empty capsule tracks for remaining overs in the innings */}
            {Array.from({ length: maxOvers }, (_, idx) => {
              const overNum = domainStart + idx;
              if (activeSummaries.some((s) => s.overNumber === overNum)) return null;
              const x = PAD_L + idx * slot + (slot - barWidth) / 2;
              return (
                <rect
                  key={`ghost-${overNum}`}
                  x={x}
                  y={PAD_T}
                  width={barWidth}
                  height={innerH}
                  rx={barWidth / 2}
                  fill="var(--kb-surface-elevated)"
                  opacity="0.4"
                  aria-hidden="true"
                />
              );
            })}
            {activeSummaries.map((s) => {
              const localIdx = s.overNumber - domainStart;
              const x = PAD_L + localIdx * slot + (slot - barWidth) / 2;
              const barH = Math.max(6, (s.runs / maxOverRuns) * innerH);
              const y = PAD_T + innerH - barH;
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
                    height={innerH}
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
            height={chartHeight}
            viewBox={`0 0 ${svgW} ${chartHeight}`}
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
              const y = PAD_T + innerH - (t / maxCumRuns) * innerH;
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
                x={xForOver(domainStart + ov - 1)}
                y={chartHeight - 7}
                textAnchor="middle"
                fontSize="11"
                fill="var(--kb-text-muted)"
              >
                {ov === 1 ? `Ov ${domainStart + ov}` : domainStart + ov}
              </text>
            ))}
            {s1.length > 0 && (
              <>
                {s2.length === 0 && (
                  <path
                    d={shiftAreaPath(s1, maxCumRuns, (s) => s.cumulativeRuns)}
                    fill="url(#kb-worm-mint)"
                  />
                )}
                <polyline
                  fill="none"
                  stroke={s2.length > 0 ? 'var(--kb-blue)' : 'var(--kb-accent)'}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={shiftPolyline(s1, maxCumRuns, (s) => s.cumulativeRuns)}
                />
                {s1.map((s) => {
                  const cx = xForOver(s.overNumber);
                  const cy = PAD_T + innerH - (s.cumulativeRuns / maxCumRuns) * innerH;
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
                  d={shiftAreaPath(s2, maxCumRuns, (s) => s.cumulativeRuns)}
                  fill="url(#kb-worm-mint)"
                />
                <polyline
                  fill="none"
                  stroke="var(--kb-accent)"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={shiftPolyline(s2, maxCumRuns, (s) => s.cumulativeRuns)}
                />
                {s2.map((s) => {
                  const cx = xForOver(s.overNumber);
                  const cy = PAD_T + innerH - (s.cumulativeRuns / maxCumRuns) * innerH;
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
            height={chartHeight}
            viewBox={`0 0 ${svgW} ${chartHeight}`}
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
              const y = PAD_T + innerH - (t / maxMomentum) * innerH;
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
                x={xForOver(domainStart + ov - 1)}
                y={chartHeight - 7}
                textAnchor="middle"
                fontSize="11"
                fill="var(--kb-text-muted)"
              >
                {ov === 1 ? `Ov ${domainStart + ov}` : domainStart + ov}
              </text>
            ))}
            <path
              d={shiftAreaPath(activeSummaries, maxMomentum, (s) => s.momentumRuns ?? s.runs)}
              fill="url(#kb-mom-mint)"
            />
            <polyline
              fill="none"
              stroke="var(--kb-accent)"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={shiftPolyline(activeSummaries, maxMomentum, (s) => s.momentumRuns ?? s.runs)}
            />
          </svg>
        )}
      </div>

      {/* Historical Replay Controls (compact omits redundant scrubber noise on overview) */}
      {!compact && activeAll.length > 1 && (
        <div className="mt-2.5 flex flex-col gap-2 rounded-[14px] bg-[var(--kb-surface-elevated)] px-3 py-2.5 text-[11px]">
          <div className="flex items-center gap-3">
            <label
              htmlFor={compact ? 'over-replay-scrubber-compact' : 'over-replay-scrubber'}
              className="kb-num shrink-0 font-bold text-[var(--kb-text-secondary)]"
            >
              Ov {effectiveCap + 1}/{latestOverIdx + 1}
            </label>
            <input
              id={compact ? 'over-replay-scrubber-compact' : 'over-replay-scrubber'}
              type="range"
              min={0}
              max={latestOverIdx}
              step={1}
              value={effectiveCap}
              onChange={(e) => {
                setReplayPlaying(false);
                const v = Number(e.target.value);
                setReplayOver(v >= latestOverIdx ? null : v);
              }}
              className="h-1.5 flex-1 cursor-pointer accent-[var(--kb-accent)]"
            />
          </div>
          {!compact && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (replayPlaying) {
                      setReplayPlaying(false);
                    } else {
                      if (!isReplaying) setReplayOver(0);
                      setReplayPlaying(true);
                    }
                  }}
                  aria-label={replayPlaying ? 'Pause replay' : 'Play replay'}
                  className="kb-press inline-flex h-7 items-center gap-1 rounded-full bg-[var(--kb-accent)] px-2.5 font-bold text-[var(--kb-accent-ink)]"
                >
                  {replayPlaying ? (
                    <Pause className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Play className="h-3 w-3" aria-hidden="true" />
                  )}
                  {replayPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayOver(Math.max(0, effectiveCap - 1));
                  }}
                  disabled={effectiveCap <= 0}
                  aria-label="Previous over"
                  className="kb-press inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--kb-surface)] text-[var(--kb-text)] disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReplayPlaying(false);
                    const next = effectiveCap + 1;
                    setReplayOver(next >= latestOverIdx ? null : next);
                  }}
                  disabled={!isReplaying}
                  aria-label="Next over"
                  className="kb-press inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--kb-surface)] text-[var(--kb-text)] disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setReplaySpeed((s) => (s === 1 ? 2 : 1))}
                  className="kb-press h-7 rounded-full bg-[var(--kb-surface)] px-2.5 font-bold text-[var(--kb-text)]"
                >
                  {replaySpeed}×
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleJumpKeyMoment}
                  className="kb-press h-7 rounded-full bg-[var(--kb-surface)] px-2.5 font-bold text-[var(--kb-warning)]"
                >
                  Key moment
                </button>
                {isReplaying && (
                  <button
                    type="button"
                    onClick={() => {
                      setReplayPlaying(false);
                      setReplayOver(null);
                    }}
                    className="kb-press inline-flex h-7 items-center gap-1 rounded-full bg-[var(--kb-text)] px-2.5 font-bold text-[var(--kb-surface)]"
                  >
                    <Radio className="h-3 w-3" aria-hidden="true" />
                    Live
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quiet phase breakdown row */}
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--kb-border)] pt-3 text-[11px]">
        <div>
          <dt className="text-[var(--kb-text-muted)]">PP (1–6)</dt>
          <dd className="kb-num font-bold text-[var(--kb-text)]">
            {phaseRuns(fullPhaseSummaries, 0, 5)} runs
          </dd>
        </div>
        <div>
          <dt className="text-[var(--kb-text-muted)]">Mid (7–15)</dt>
          <dd className="kb-num font-bold text-[var(--kb-text)]">
            {phaseRuns(fullPhaseSummaries, 6, 14)} runs
          </dd>
        </div>
        <div>
          <dt className="text-[var(--kb-text-muted)]">Death (16–20)</dt>
          <dd className="kb-num font-bold text-[var(--kb-text)]">
            {phaseRuns(fullPhaseSummaries, 15, 19)} runs
          </dd>
        </div>
      </dl>
    </article>
  );
}
