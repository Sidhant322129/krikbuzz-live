import { useState } from 'react';
import { CheckCircle2, ClipboardList, Trophy } from 'lucide-react';
import type { ScorecardInnings, ScorecardMatchResult, ScorecardTeamInfo } from '@krikbuzz/shared';

interface ScorecardPanelProps {
  innings: ScorecardInnings[];
  homeTeam?: ScorecardTeamInfo | null;
  awayTeam?: ScorecardTeamInfo | null;
  targetRuns?: number | null;
  requiredRunRate?: number | null;
  result?: ScorecardMatchResult | null;
  currentInningsNumber: number;
}

export function ScorecardPanel({
  innings,
  targetRuns,
  requiredRunRate,
  result,
  currentInningsNumber,
}: ScorecardPanelProps) {
  const defaultIdx = Math.max(
    0,
    innings.findIndex((i) => i.inningsNumber === currentInningsNumber),
  );
  const [selectedInningsNumber, setSelectedInningsNumber] = useState<number | null>(null);

  if (innings.length === 0) {
    return (
      <section
        id="section-scorecard"
        aria-labelledby="scorecard-heading"
        className="scroll-mt-24 rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
      >
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-[var(--kb-accent)]" aria-hidden="true" />
          <h2 id="scorecard-heading" className="text-base font-bold text-[var(--kb-text)]">
            Full Scorecard
          </h2>
        </div>
        <p className="mt-3 text-sm text-[var(--kb-text-muted)]">
          Detailed batting and bowling figures appear once deliveries are recorded for this cycle.
        </p>
      </section>
    );
  }

  const activeInnings =
    innings.find((i) => i.inningsNumber === selectedInningsNumber) ??
    innings[defaultIdx] ??
    innings[0];

  if (!activeInnings) return null;

  return (
    <section
      id="section-scorecard"
      aria-labelledby="scorecard-heading"
      className="scroll-mt-24 rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-[var(--kb-accent)]" aria-hidden="true" />
          <h2 id="scorecard-heading" className="text-base font-bold text-[var(--kb-text)]">
            Full Scorecard
          </h2>
        </div>

        <div
          role="tablist"
          aria-label="Select innings"
          className="flex flex-wrap items-center gap-1.5"
        >
          {innings.map((inn) => {
            const isSelected = inn.inningsNumber === activeInnings.inningsNumber;
            return (
              <button
                key={inn.inningsNumber}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedInningsNumber(inn.inningsNumber)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  isSelected
                    ? 'border-[var(--kb-accent)] bg-[var(--kb-accent)] text-white'
                    : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
                }`}
              >
                {inn.battingTeam.shortCode} {inn.totalRuns}/{inn.wickets} ({inn.overs})
              </button>
            );
          })}
        </div>
      </div>

      {/* Match result or chase target banner */}
      {result && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--kb-accent)]/30 bg-[var(--kb-accent-soft)] px-3 py-2 text-sm font-semibold text-[var(--kb-accent)]">
          <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{result.summary}</span>
        </div>
      )}

      {/* Team comparison strip */}
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {innings.map((inn) => (
          <div
            key={`cmp-${inn.inningsNumber}`}
            className="flex items-center justify-between rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3 py-2 text-xs"
          >
            <div>
              <span className="font-bold text-[var(--kb-text)]">{inn.battingTeam.name}</span>
              <span className="ml-1.5 text-[var(--kb-text-muted)] uppercase">({inn.status})</span>
            </div>
            <div className="text-right font-mono text-[var(--kb-text)]">
              <span className="font-bold">
                {inn.totalRuns}/{inn.wickets}
              </span>{' '}
              <span className="text-[var(--kb-text-muted)]">
                ({inn.overs} ov · RR {inn.runRate.toFixed(2)})
              </span>
            </div>
          </div>
        ))}
      </div>

      {targetRuns !== null && targetRuns !== undefined && !result && (
        <p className="mt-3 text-xs font-medium text-[var(--kb-text-muted)]">
          Target: <span className="font-bold text-[var(--kb-text)]">{targetRuns}</span>
          {typeof requiredRunRate === 'number' && requiredRunRate > 0 && (
            <>
              {' '}
              · Required Run Rate:{' '}
              <span className="font-bold text-[var(--kb-text)]">{requiredRunRate.toFixed(2)}</span>
            </>
          )}
        </p>
      )}

      {/* Batting Table */}
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
            Batting — {activeInnings.battingTeam.name}
          </h3>
          {activeInnings.reconciliation.matchesTotal && (
            <span
              title="Batter runs + Extras equals total runs"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--kb-accent)]"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Reconciled
            </span>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-[var(--kb-border)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[11px] font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
                <th scope="col" className="px-3 py-2">
                  Batter
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  R
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  B
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  4s
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  6s
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  SR
                </th>
              </tr>
            </thead>
            <tbody>
              {activeInnings.batting.map((b) => (
                <tr key={b.playerId} className="border-b border-[var(--kb-border)] last:border-b-0">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-[var(--kb-text)]">
                      {b.name}
                      {b.status === 'batting' && (
                        <span
                          className="ml-1 text-[var(--kb-accent)]"
                          aria-label="currently batting"
                        >
                          *
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--kb-text-muted)]">{b.dismissalText}</div>
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-bold text-[var(--kb-text)]">
                    {b.runs}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {b.ballsFaced}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {b.fours}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {b.sixes}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {b.strikeRate.toFixed(1)}
                  </td>
                </tr>
              ))}
              {/* Extras Row */}
              <tr className="border-t border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/60">
                <td className="px-3 py-2 text-[var(--kb-text)]" colSpan={6}>
                  <span className="font-semibold">Extras: {activeInnings.extras.total}</span>{' '}
                  <span className="text-[11px] text-[var(--kb-text-muted)]">
                    (wd {activeInnings.extras.wides}, nb {activeInnings.extras.noBalls}, b{' '}
                    {activeInnings.extras.byes}, lb {activeInnings.extras.legByes})
                  </span>
                </td>
              </tr>
              {/* Total Row */}
              <tr className="bg-[var(--kb-surface-muted)] font-bold text-[var(--kb-text)]">
                <td className="px-3 py-2" colSpan={6}>
                  Total: {activeInnings.totalRuns}/{activeInnings.wickets} ({activeInnings.overs}{' '}
                  ov, RR {activeInnings.runRate.toFixed(2)})
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {activeInnings.yetToBat.length > 0 && (
          <p className="mt-2 text-xs text-[var(--kb-text-muted)]">
            <span className="font-semibold text-[var(--kb-text)]">Yet to bat:</span>{' '}
            {activeInnings.yetToBat.map((p) => p.name).join(', ')}
          </p>
        )}
      </div>

      {/* Bowling Table */}
      <div className="mt-6">
        <h3 className="mb-2 text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
          Bowling — {activeInnings.bowlingTeam.name}
        </h3>
        <div className="overflow-x-auto rounded-xl border border-[var(--kb-border)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[11px] font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
                <th scope="col" className="px-3 py-2">
                  Bowler
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  O
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  M
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  R
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  W
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  Econ
                </th>
                <th scope="col" className="hidden px-2 py-2 text-right sm:table-cell">
                  Wd
                </th>
                <th scope="col" className="hidden px-3 py-2 text-right sm:table-cell">
                  Nb
                </th>
              </tr>
            </thead>
            <tbody>
              {activeInnings.bowling.map((bw) => (
                <tr
                  key={bw.playerId}
                  className="border-b border-[var(--kb-border)] last:border-b-0"
                >
                  <td className="px-3 py-2 font-semibold text-[var(--kb-text)]">
                    {bw.name}
                    <span className="block text-[10px] font-normal text-[var(--kb-text-muted)] sm:hidden">
                      wd {bw.wides} · nb {bw.noBalls}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {bw.overs}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {bw.maidens}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text)]">
                    {bw.runsConceded}
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-bold text-[var(--kb-text)]">
                    {bw.wickets}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-[var(--kb-text-muted)]">
                    {bw.economy.toFixed(2)}
                  </td>
                  <td className="hidden px-2 py-2 text-right font-mono text-[var(--kb-text-muted)] sm:table-cell">
                    {bw.wides}
                  </td>
                  <td className="hidden px-3 py-2 text-right font-mono text-[var(--kb-text-muted)] sm:table-cell">
                    {bw.noBalls}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fall of Wickets & Partnerships */}
      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
            Fall of Wickets
          </h3>
          {activeInnings.fallOfWickets.length === 0 ? (
            <p className="text-xs text-[var(--kb-text-muted)]">No wickets fallen yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeInnings.fallOfWickets.map((fow) => (
                <span
                  key={fow.seq}
                  className="rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2 py-1 text-[11px] text-[var(--kb-text)]"
                >
                  <strong className="font-mono">
                    {fow.wicketNumber}-{fow.score}
                  </strong>{' '}
                  ({fow.playerName}, {fow.overs})
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
            Partnerships
          </h3>
          {activeInnings.partnerships.length === 0 ? (
            <p className="text-xs text-[var(--kb-text-muted)]">No partnership data yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {activeInnings.partnerships.map((p) => (
                <li
                  key={`p-${p.wicketNumber}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1.5"
                >
                  <span className="truncate text-[var(--kb-text)]">
                    {p.wicketNumber}. {p.batter1Name} &amp; {p.batter2Name}
                    {p.isCurrent && (
                      <span className="ml-1 text-[10px] font-semibold text-[var(--kb-accent)] uppercase">
                        current
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-mono font-semibold text-[var(--kb-text)]">
                    {p.runs} ({p.balls})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <p className="mt-5 text-[11px] text-[var(--kb-text-muted)]">
        Note: Fielder/keeper names for catches, stumpings, and run-outs, plus wagon-wheel / pitch
        coordinates, are not persisted in the ball ledger and are omitted rather than guessed.
      </p>
    </section>
  );
}
