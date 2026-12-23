import { useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import type { ScorecardInnings, ScorecardOverSummary } from '@krikbuzz/shared';

interface MatchAnalyticsPanelProps {
  innings: ScorecardInnings[];
  currentInningsNumber: number;
}

type ChartMode = 'worm' | 'manhattan';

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
  maxRuns: number,
): string {
  const pts: string[] = [`${PAD_L},${PAD_T + INNER_H}`];
  for (const s of summaries) {
    const x = PAD_L + ((s.overNumber + 1) / maxOvers) * INNER_W;
    const y = PAD_T + INNER_H - (s.cumulativeRuns / maxRuns) * INNER_H;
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
 * Lightweight, zero-dependency, theme-aware SVG Match Analytics panel.
 * Renders Worm (cumulative runs + wicket markers) and Manhattan (runs/over) charts
 * strictly from verified scorecard overSummaries.
 */
export function MatchAnalyticsPanel({ innings, currentInningsNumber }: MatchAnalyticsPanelProps) {
  const [mode, setMode] = useState<ChartMode>('worm');
  const [selectedOver, setSelectedOver] = useState<ScorecardOverSummary | null>(null);

  const inn1 = innings.find((i) => i.inningsNumber === 1);
  const inn2 = innings.find((i) => i.inningsNumber === 2);
  const activeInn =
    innings.find((i) => i.inningsNumber === currentInningsNumber) ?? inn2 ?? inn1 ?? null;

  const s1 = inn1?.overSummaries ?? [];
  const s2 = inn2?.overSummaries ?? [];
  const activeSummaries = activeInn?.overSummaries ?? [];

  if (s1.length === 0 && s2.length === 0) {
    return null;
  }

  const maxOvers = Math.max(
    1,
    ...s1.map((s) => s.overNumber + 1),
    ...s2.map((s) => s.overNumber + 1),
  );
  const maxCumRuns = Math.max(
    10,
    ...s1.map((s) => s.cumulativeRuns),
    ...s2.map((s) => s.cumulativeRuns),
  );
  const maxOverRuns = Math.max(6, ...activeSummaries.map((s) => s.runs));
  const peakOver =
    activeSummaries.length > 0
      ? activeSummaries.reduce((best, cur) => (cur.runs > best.runs ? cur : best))
      : null;

  const yTicks = [0, Math.round(maxCumRuns / 2), maxCumRuns];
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
            Match Analytics
          </p>
          <h2 id="analytics-heading" className="mt-0.5 text-base font-bold text-[var(--kb-text)]">
            {mode === 'worm'
              ? 'Cumulative Runs (Worm)'
              : `Runs per Over — I${activeInn?.inningsNumber ?? 1}`}
          </h2>
        </div>

        <div role="tablist" aria-label="Chart view" className="flex items-center gap-1.5">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'worm'}
            onClick={() => setMode('worm')}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              mode === 'worm'
                ? 'border-[var(--kb-accent)] bg-[var(--kb-accent)] text-white'
                : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
            }`}
          >
            <TrendingUp className="h-3 w-3" aria-hidden="true" />
            Worm
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'manhattan'}
            onClick={() => setMode('manhattan')}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              mode === 'manhattan'
                ? 'border-[var(--kb-accent)] bg-[var(--kb-accent)] text-white'
                : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
            }`}
          >
            <BarChart3 className="h-3 w-3" aria-hidden="true" />
            Manhattan
          </button>
        </div>
      </div>

      {/* Responsive SVG chart */}
      <div className="mt-4 overflow-x-auto">
        {mode === 'worm' ? (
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
                  points={buildPolyline(s1, maxOvers, maxCumRuns)}
                />
                {s1
                  .filter((s) => s.wickets > 0)
                  .map((s) => {
                    const cx = PAD_L + ((s.overNumber + 1) / maxOvers) * INNER_W;
                    const cy = PAD_T + INNER_H - (s.cumulativeRuns / maxCumRuns) * INNER_H;
                    return (
                      <circle
                        key={`w1-${s.overNumber}`}
                        cx={cx}
                        cy={cy}
                        r="4"
                        fill="var(--kb-danger)"
                      >
                        <title>
                          I1 Over {s.overNumber + 1}: {s.cumulativeRuns} ({s.wickets}w)
                        </title>
                      </circle>
                    );
                  })}
              </>
            )}

            {s2.length > 0 && (
              <>
                <polyline
                  fill="none"
                  stroke="var(--kb-accent)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  points={buildPolyline(s2, maxOvers, maxCumRuns)}
                />
                {s2
                  .filter((s) => s.wickets > 0)
                  .map((s) => {
                    const cx = PAD_L + ((s.overNumber + 1) / maxOvers) * INNER_W;
                    const cy = PAD_T + INNER_H - (s.cumulativeRuns / maxCumRuns) * INNER_H;
                    return (
                      <circle
                        key={`w2-${s.overNumber}`}
                        cx={cx}
                        cy={cy}
                        r="4"
                        fill="var(--kb-danger)"
                      >
                        <title>
                          I2 Over {s.overNumber + 1}: {s.cumulativeRuns} ({s.wickets}w)
                        </title>
                      </circle>
                    );
                  })}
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

      {/* Legend & selected over readout */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--kb-text-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          {inn1 && (
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-4 rounded bg-[var(--kb-text-muted)]" />
              I1 {inn1.battingTeam.shortCode} ({inn1.totalRuns})
            </span>
          )}
          {inn2 && (
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-4 rounded bg-[var(--kb-accent)]" />
              I2 {inn2.battingTeam.shortCode} ({inn2.totalRuns})
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[var(--kb-danger)]" />
            Wicket over
          </span>
        </div>
        {mode === 'manhattan' && selectedOver && (
          <span className="font-mono font-semibold text-[var(--kb-text)]">
            Over {selectedOver.overNumber + 1}: {selectedOver.runs}r · {selectedOver.wickets}w (Cum{' '}
            {selectedOver.cumulativeRuns})
          </span>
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
