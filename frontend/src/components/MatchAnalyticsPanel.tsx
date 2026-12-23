import { useState } from 'react';
import { BarChart3, History, Radio, Table2, TrendingUp, Zap } from 'lucide-react';
import type { ScorecardInnings, ScorecardOverSummary } from '@krikbuzz/shared';

interface MatchAnalyticsPanelProps {
  innings: ScorecardInnings[];
  currentInningsNumber: number;
}

type ChartMode = 'worm' | 'manhattan' | 'momentum' | 'table';
type TimelineFilter = 'all' | 'wickets' | 'boundaries' | 'extras';

const W = 560;
const H = 220;
const PAD_L = 40;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 28;
const INNER_W = W - PAD_L - PAD_R;
const INNER_H = H - PAD_T - PAD_B;

function buildPolyline(
  summaries: ScorecardOverSummary[],
  maxOvers: number,
  maxValue: number,
  accessor: (s: ScorecardOverSummary) => number,
): string {
  const pts: string[] = [`${PAD_L},${PAD_T + INNER_H}`];
  for (const s of summaries) {
    const x = PAD_L + ((s.overNumber + 1) / maxOvers) * INNER_W;
    const y = PAD_T + INNER_H - (accessor(s) / maxValue) * INNER_H;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

function phaseRuns(summaries: ScorecardOverSummary[], startOver: number, endOver: number): number {
  return summaries
    .filter((s) => s.overNumber >= startOver && s.overNumber <= endOver)
    .reduce((sum, s) => sum + s.runs, 0);
}

/**
 * Lightweight, zero-dependency, theme-aware Match Analytics & Replay Scrubber (D1/D2/D6).
 * - Worm, Manhattan, Momentum (rolling 12 legal balls incl. intervening extras), & accessible Table
 * - Keyboard-operable over scrubber strictly separating historical view from the live cursor
 */
export function MatchAnalyticsPanel({ innings, currentInningsNumber }: MatchAnalyticsPanelProps) {
  const [mode, setMode] = useState<ChartMode>('worm');
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [replayOver, setReplayOver] = useState<number | null>(null);
  const [selectedOver, setSelectedOver] = useState<ScorecardOverSummary | null>(null);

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

  const yTicks = [0, Math.round(maxCumRuns / 2), maxCumRuns];
  const momTicks = [0, Math.round(maxMomentum / 2), maxMomentum];
  const barYticks = [0, Math.round(maxOverRuns / 2), maxOverRuns];
  const barWidth = Math.max(8, Math.min(28, INNER_W / maxOvers - 4));

  return (
    <section
      id="section-analytics"
      aria-labelledby="analytics-heading"
      className="scroll-mt-24 rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
            <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
            Match Analytics &amp; Replay
          </p>
          <h2 id="analytics-heading" className="mt-0.5 text-base font-bold text-[var(--kb-text)]">
            {mode === 'worm'
              ? 'Cumulative Runs (Worm)'
              : mode === 'manhattan'
                ? `Runs per Over — I${activeInn?.inningsNumber ?? 1}`
                : mode === 'momentum'
                  ? 'Momentum (Rolling 12 Legal Balls)'
                  : `Over-by-Over Timeline — I${activeInn?.inningsNumber ?? 1}`}
          </h2>
        </div>

        <div
          role="tablist"
          aria-label="Analytics view"
          className="flex flex-wrap items-center gap-1.5"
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
              onClick={() => setMode(id)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === id
                  ? 'border-[var(--kb-accent)] bg-[var(--kb-accent)] text-white'
                  : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
              }`}
            >
              <Icon className="h-3 w-3" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Explicit Replay Mode Banner */}
      {isReplaying && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--kb-warning)]/40 bg-[var(--kb-warning-soft)] px-3 py-2 text-xs font-semibold text-[var(--kb-warning)]"
        >
          <span className="flex items-center gap-1.5">
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            REPLAY MODE — Viewing through Over {effectiveCap + 1} (live stream still updating)
          </span>
          <button
            type="button"
            onClick={() => setReplayOver(null)}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--kb-accent)] px-2.5 py-1 text-[11px] font-semibold text-white"
          >
            <Radio className="h-3 w-3" aria-hidden="true" />
            Jump to live (+{newerOvers} ov)
          </button>
        </div>
      )}

      {/* Keyboard-operable Over Scrubber */}
      {activeAll.length > 1 && (
        <div className="mt-3 flex items-center gap-3 text-xs">
          <label
            htmlFor="over-replay-scrubber"
            className="shrink-0 font-semibold text-[var(--kb-text-muted)]"
          >
            Scrub to Over {effectiveCap + 1}/{latestOverIdx + 1}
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

      {/* Chart or Accessible Data Table */}
      <div className="mt-4 overflow-x-auto">
        {mode === 'table' ? (
          <div>
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter overs">
              {(['all', 'wickets', 'boundaries', 'extras'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                    filter === f
                      ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                      : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[11px] font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
                  <th scope="col" className="px-2.5 py-2">
                    Over
                  </th>
                  <th scope="col" className="px-2 py-2 text-right">
                    Runs
                  </th>
                  <th scope="col" className="px-2 py-2 text-right">
                    Cum
                  </th>
                  <th scope="col" className="px-2 py-2 text-right">
                    W
                  </th>
                  <th scope="col" className="px-2 py-2 text-right">
                    RR
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right">
                    Mom (12b)
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredSummaries.map((s) => (
                  <tr
                    key={`row-${s.overNumber}`}
                    className="border-b border-[var(--kb-border)] last:border-b-0"
                  >
                    <td className="px-2.5 py-1.5 font-mono font-semibold text-[var(--kb-text)]">
                      {s.overNumber + 1}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-[var(--kb-text)]">
                      {s.runs}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-[var(--kb-text-muted)]">
                      {s.cumulativeRuns}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold text-[var(--kb-danger)]">
                      {s.wickets}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-[var(--kb-text-muted)]">
                      {s.runRate.toFixed(2)}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-[var(--kb-accent)]">
                      {s.momentumRuns ?? s.runs}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : mode === 'worm' ? (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Worm chart comparing cumulative runs over overs"
            className="h-auto w-full min-w-[300px]"
          >
            {yTicks.map((t) => {
              const y = PAD_T + INNER_H - (t / maxCumRuns) * INNER_H;
              return (
                <g key={t}>
                  <line
                    x1={PAD_L}
                    x2={W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="var(--kb-border)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={PAD_L - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--kb-text-muted)"
                  >
                    {t}
                  </text>
                </g>
              );
            })}
            {s1.length > 0 && (
              <>
                <polyline
                  fill="none"
                  stroke="var(--kb-text-muted)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  points={buildPolyline(s1, maxOvers, maxCumRuns, (s) => s.cumulativeRuns)}
                />
                {s1
                  .filter((s) => s.wickets > 0)
                  .map((s) => (
                    <circle
                      key={`w1-${s.overNumber}`}
                      cx={PAD_L + ((s.overNumber + 1) / maxOvers) * INNER_W}
                      cy={PAD_T + INNER_H - (s.cumulativeRuns / maxCumRuns) * INNER_H}
                      r="4"
                      fill="var(--kb-danger)"
                    >
                      <title>
                        I1 Over {s.overNumber + 1}: {s.cumulativeRuns} ({s.wickets}w)
                      </title>
                    </circle>
                  ))}
              </>
            )}
            {s2.length > 0 && (
              <>
                <polyline
                  fill="none"
                  stroke="var(--kb-accent)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  points={buildPolyline(s2, maxOvers, maxCumRuns, (s) => s.cumulativeRuns)}
                />
                {s2
                  .filter((s) => s.wickets > 0)
                  .map((s) => (
                    <circle
                      key={`w2-${s.overNumber}`}
                      cx={PAD_L + ((s.overNumber + 1) / maxOvers) * INNER_W}
                      cy={PAD_T + INNER_H - (s.cumulativeRuns / maxCumRuns) * INNER_H}
                      r="4"
                      fill="var(--kb-danger)"
                    >
                      <title>
                        I2 Over {s.overNumber + 1}: {s.cumulativeRuns} ({s.wickets}w)
                      </title>
                    </circle>
                  ))}
              </>
            )}
            <text x={PAD_L} y={H - 6} fontSize="10" fill="var(--kb-text-muted)">
              Ov 1
            </text>
            <text
              x={W - PAD_R}
              y={H - 6}
              textAnchor="end"
              fontSize="10"
              fill="var(--kb-text-muted)"
            >
              Ov {maxOvers}
            </text>
          </svg>
        ) : mode === 'momentum' ? (
          <div>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label="Momentum chart showing rolling 12 legal ball runs"
              className="h-auto w-full min-w-[300px]"
            >
              {momTicks.map((t) => {
                const y = PAD_T + INNER_H - (t / maxMomentum) * INNER_H;
                return (
                  <g key={t}>
                    <line
                      x1={PAD_L}
                      x2={W - PAD_R}
                      y1={y}
                      y2={y}
                      stroke="var(--kb-border)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={PAD_L - 6}
                      y={y + 3}
                      textAnchor="end"
                      fontSize="10"
                      fill="var(--kb-text-muted)"
                    >
                      {t}
                    </text>
                  </g>
                );
              })}
              <polyline
                fill="none"
                stroke="var(--kb-accent)"
                strokeWidth="2.5"
                strokeLinejoin="round"
                points={buildPolyline(
                  activeSummaries,
                  maxOvers,
                  maxMomentum,
                  (s) => s.momentumRuns ?? s.runs,
                )}
              />
              <text x={PAD_L} y={H - 6} fontSize="10" fill="var(--kb-text-muted)">
                Ov 1
              </text>
              <text
                x={W - PAD_R}
                y={H - 6}
                textAnchor="end"
                fontSize="10"
                fill="var(--kb-text-muted)"
              >
                Ov {maxOvers}
              </text>
            </svg>
            <p className="mt-1 text-[10px] text-[var(--kb-text-muted)]">
              Formula: total runs (including intervening wides, no-balls, byes, and leg-byes) across
              the last 12 legal balls bowled. Fewer than 12 legal balls uses all deliveries so far.
            </p>
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Manhattan bar chart of runs per over"
            className="h-auto w-full min-w-[300px]"
          >
            {barYticks.map((t) => {
              const y = PAD_T + INNER_H - (t / maxOverRuns) * INNER_H;
              return (
                <g key={t}>
                  <line
                    x1={PAD_L}
                    x2={W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="var(--kb-border)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={PAD_L - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--kb-text-muted)"
                  >
                    {t}
                  </text>
                </g>
              );
            })}
            {activeSummaries.map((s) => {
              const slot = INNER_W / maxOvers;
              const x = PAD_L + s.overNumber * slot + (slot - barWidth) / 2;
              const barH = Math.max(2, (s.runs / maxOverRuns) * INNER_H);
              const y = PAD_T + INNER_H - barH;
              return (
                <g
                  key={`b-${s.overNumber}`}
                  onClick={() => setSelectedOver(s)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barH}
                    rx="3"
                    fill={
                      selectedOver?.overNumber === s.overNumber
                        ? 'var(--kb-text)'
                        : 'var(--kb-accent)'
                    }
                  >
                    <title>
                      Over {s.overNumber + 1}: {s.runs} runs, {s.wickets}w (RR{' '}
                      {s.runRate.toFixed(2)})
                    </title>
                  </rect>
                  {s.wickets > 0 && (
                    <circle
                      cx={x + barWidth / 2}
                      cy={Math.max(8, y - 6)}
                      r="3.5"
                      fill="var(--kb-danger)"
                    />
                  )}
                </g>
              );
            })}
            <text x={PAD_L} y={H - 6} fontSize="10" fill="var(--kb-text-muted)">
              Ov 1
            </text>
            <text
              x={W - PAD_R}
              y={H - 6}
              textAnchor="end"
              fontSize="10"
              fill="var(--kb-text-muted)"
            >
              Ov {maxOvers}
            </text>
          </svg>
        )}
      </div>

      {/* Phase breakdown */}
      <dl className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
            Powerplay (1–6)
          </dt>
          <dd className="font-mono font-bold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 0, 5)} runs
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
            Middle (7–15)
          </dt>
          <dd className="font-mono font-bold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 6, 14)} runs
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
            Death (16–20)
          </dt>
          <dd className="font-mono font-bold text-[var(--kb-text)]">
            {phaseRuns(activeSummaries, 15, 19)} runs
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1.5">
          <dt className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
            Peak Over
          </dt>
          <dd className="font-mono font-bold text-[var(--kb-accent)]">
            {peakOver ? `Ov ${peakOver.overNumber + 1} (${peakOver.runs}r)` : '—'}
          </dd>
        </div>
      </dl>
    </section>
  );
}
