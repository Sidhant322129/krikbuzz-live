import { useState } from 'react';
import { CheckCircle2, ClipboardList, Trophy } from 'lucide-react';
import type {
  ScorecardBatterRow,
  ScorecardBowlerRow,
  ScorecardInnings,
  ScorecardMatchResult,
  ScorecardTeamInfo,
} from '@krikbuzz/shared';

interface ScorecardPanelProps {
  innings: ScorecardInnings[];
  homeTeam?: ScorecardTeamInfo | null;
  awayTeam?: ScorecardTeamInfo | null;
  targetRuns?: number | null;
  requiredRunRate?: number | null;
  result?: ScorecardMatchResult | null;
  currentInningsNumber: number;
  selectedInningsNumber?: number | null;
  onSelectInningsNumber?: (num: number) => void;
  onSelectBatter?: (batter: ScorecardBatterRow, inn: ScorecardInnings) => void;
  onSelectBowler?: (bowler: ScorecardBowlerRow, inn: ScorecardInnings) => void;
  heading?: string;
}

export function ScorecardPanel({
  innings,
  targetRuns,
  requiredRunRate,
  result,
  currentInningsNumber,
  selectedInningsNumber: externalSelected,
  onSelectInningsNumber,
  onSelectBatter,
  onSelectBowler,
  heading = 'Full scorecard',
}: ScorecardPanelProps) {
  const defaultIdx = Math.max(
    0,
    innings.findIndex((i) => i.inningsNumber === currentInningsNumber),
  );
  const [localSelected, setLocalSelected] = useState<number | null>(null);
  const selectedInningsNumber = externalSelected !== undefined ? externalSelected : localSelected;
  const setSelectedInningsNumber = onSelectInningsNumber ?? setLocalSelected;

  if (innings.length === 0) {
    return (
      <section
        id="section-scorecard"
        aria-labelledby="scorecard-heading"
        className="kb-card scroll-mt-24 p-6"
      >
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-[var(--kb-accent-text)]" aria-hidden="true" />
          <h2
            id="scorecard-heading"
            tabIndex={-1}
            className="scroll-mt-24 rounded-md text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)] focus-visible:outline-2"
          >
            Full scorecard
          </h2>
        </div>
        <p className="mt-3 text-[13px] text-[var(--kb-text-muted)]">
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

  const maxPartnershipRuns = Math.max(1, ...activeInnings.partnerships.map((p) => p.runs));

  return (
    <section
      id="section-scorecard"
      aria-labelledby="scorecard-heading"
      className="kb-card kb-card-pad scroll-mt-24"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kb-border)] pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]">
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2
              id="scorecard-heading"
              tabIndex={-1}
              className="scroll-mt-24 rounded-md text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)] focus-visible:outline-2"
            >
              {heading}
            </h2>
            <p className="text-[12px] text-[var(--kb-text-muted)]">
              Reconciled batting, bowling &amp; partnerships
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Select innings"
          className="inline-flex flex-wrap items-center gap-1 rounded-full bg-[var(--kb-surface-elevated)] p-1"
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
                className={`kb-press kb-num rounded-full px-3.5 py-1.5 text-[12px] font-bold transition-all ${
                  isSelected
                    ? 'bg-[var(--kb-surface)] text-[var(--kb-text)] shadow-[0_1px_4px_rgba(0,0,0,0.1)]'
                    : 'text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
                }`}
              >
                {inn.battingTeam.shortCode} {inn.totalRuns}/{inn.wickets} ({inn.overs})
              </button>
            );
          })}
        </div>
      </div>

      {/* Match result banner */}
      {result && (
        <div
          aria-live="polite"
          className="kb-animate-settle mt-4 flex items-center gap-2.5 rounded-2xl border border-[var(--kb-six-text)]/25 bg-[var(--kb-six-soft)] px-3.5 py-2.5 text-sm font-bold text-[var(--kb-six-text)]"
        >
          <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{result.summary}</span>
        </div>
      )}

      {/* Team comparison strip */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {innings.map((inn) => {
          const isCurrent = inn.inningsNumber === activeInnings.inningsNumber;
          return (
            <div
              key={`cmp-${inn.inningsNumber}`}
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs transition-colors ${
                isCurrent
                  ? 'border-[var(--kb-accent)]/40 bg-[var(--kb-surface-elevated)]'
                  : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/60'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-6 min-w-9 shrink-0 items-center justify-center rounded bg-[var(--kb-surface)] px-1.5 text-[10px] font-extrabold text-[var(--kb-text)]">
                  {inn.battingTeam.shortCode}
                </span>
                <div className="min-w-0">
                  <span className="block truncate font-bold text-[var(--kb-text)]">
                    {inn.battingTeam.name}
                  </span>
                  <span className="text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
                    {inn.status}
                  </span>
                </div>
              </div>
              <div className="kb-num shrink-0 whitespace-nowrap text-right font-mono text-[var(--kb-text)]">
                <span className="font-extrabold">
                  {inn.totalRuns}/{inn.wickets}
                </span>
                <span className="block text-[10px] text-[var(--kb-text-muted)]">
                  {inn.overs} ov · RR {inn.runRate.toFixed(2)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {targetRuns !== null && targetRuns !== undefined && !result && (
        <p className="kb-num mt-3 text-xs font-medium text-[var(--kb-text-muted)]">
          Target: <strong className="text-[var(--kb-text)]">{targetRuns}</strong>
          {typeof requiredRunRate === 'number' && requiredRunRate > 0 && (
            <>
              {' '}
              · Required Run Rate:{' '}
              <strong className="text-[var(--kb-four-text)]">{requiredRunRate.toFixed(2)}</strong>
            </>
          )}
        </p>
      )}

      {/* Batting Table */}
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
            Batting — {activeInnings.battingTeam.name}
          </h3>
          {activeInnings.reconciliation.matchesTotal && (
            <span
              title="Batter runs + Extras equals total runs"
              className="inline-flex items-center gap-1 rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-accent-text)]"
            >
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Reconciled
            </span>
          )}
        </div>

        <div className="overflow-x-auto rounded-[16px] bg-[var(--kb-surface-elevated)]/40">
          <table className="w-full max-w-full border-collapse text-left text-xs">
            <caption className="sr-only">
              Batting scorecard for {activeInnings.battingTeam.name}
            </caption>
            <thead>
              <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] text-xs font-semibold text-[var(--kb-text-muted)]">
                <th
                  scope="col"
                  className="sticky left-0 z-10 min-w-[160px] bg-[var(--kb-surface-elevated)] px-3.5 py-2.5"
                >
                  Batter
                </th>
                <th scope="col" className="w-14 px-2.5 py-2.5 text-right">
                  R
                </th>
                <th scope="col" className="w-14 px-2.5 py-2.5 text-right">
                  B
                </th>
                <th
                  scope="col"
                  className="w-12 px-2.5 py-2.5 text-right text-[var(--kb-four-text)]"
                >
                  4s
                </th>
                <th scope="col" className="w-12 px-2.5 py-2.5 text-right text-[var(--kb-six-text)]">
                  6s
                </th>
                <th scope="col" className="w-16 px-3.5 py-2.5 text-right">
                  SR
                </th>
              </tr>
            </thead>
            <tbody>
              {activeInnings.batting.map((b) => (
                <tr
                  key={b.playerId}
                  className={`border-b border-[var(--kb-border)]/70 transition-colors last:border-b-0 ${
                    b.status === 'batting'
                      ? 'bg-[var(--kb-accent-soft)]/35'
                      : 'hover:bg-[var(--kb-surface-muted)]/50'
                  }`}
                >
                  <td
                    className={`sticky left-0 z-10 min-w-[160px] px-3.5 py-2.5 ${
                      b.status === 'batting' ? 'bg-[var(--kb-surface)]' : 'bg-[var(--kb-surface)]'
                    }`}
                  >
                    {onSelectBatter ? (
                      <button
                        type="button"
                        onClick={() => onSelectBatter(b, activeInnings)}
                        className="group text-left"
                      >
                        <div className="font-semibold text-[var(--kb-text)] group-hover:text-[var(--kb-accent-text)] group-hover:underline">
                          {b.name}
                          {b.status === 'batting' && (
                            <span
                              className="ml-1 font-bold text-[var(--kb-accent-text)]"
                              aria-label="currently batting"
                            >
                              *
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--kb-text-muted)]">{b.dismissalText}</div>
                      </button>
                    ) : (
                      <>
                        <div className="font-semibold text-[var(--kb-text)]">
                          {b.name}
                          {b.status === 'batting' && (
                            <span
                              className="ml-1 font-bold text-[var(--kb-accent-text)]"
                              aria-label="currently batting"
                            >
                              *
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--kb-text-muted)]">{b.dismissalText}</div>
                      </>
                    )}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-sm font-extrabold text-[var(--kb-text)]">
                    {b.runs}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-[var(--kb-text-muted)]">
                    {b.ballsFaced}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono font-semibold text-[var(--kb-four-text)]">
                    {b.fours}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono font-semibold text-[var(--kb-six-text)]">
                    {b.sixes}
                  </td>
                  <td className="kb-num px-3.5 py-2.5 text-right font-mono text-[var(--kb-text-secondary)]">
                    {b.strikeRate.toFixed(1)}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/50">
                <td className="px-3.5 py-2 text-[var(--kb-text-secondary)]" colSpan={6}>
                  <span className="font-bold text-[var(--kb-text)]">
                    Extras: {activeInnings.extras.total}
                  </span>{' '}
                  <span className="kb-num font-mono text-[11px] text-[var(--kb-text-muted)]">
                    (wd {activeInnings.extras.wides}, nb {activeInnings.extras.noBalls}, b{' '}
                    {activeInnings.extras.byes}, lb {activeInnings.extras.legByes})
                  </span>
                </td>
              </tr>
              <tr className="bg-[var(--kb-surface-elevated)] font-bold text-[var(--kb-text)]">
                <td className="kb-num px-3.5 py-2.5" colSpan={6}>
                  Total: {activeInnings.totalRuns}/{activeInnings.wickets} ({activeInnings.overs}{' '}
                  ov, RR {activeInnings.runRate.toFixed(2)})
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {activeInnings.yetToBat.length > 0 && (
          <p className="mt-2.5 text-xs text-[var(--kb-text-muted)]">
            <span className="font-bold text-[var(--kb-text-secondary)]">Yet to bat:</span>{' '}
            {activeInnings.yetToBat.map((p) => p.name).join(', ')}
          </p>
        )}
      </div>

      {/* Bowling Table */}
      <div className="mt-6">
        <h3 className="mb-2 text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
          Bowling — {activeInnings.bowlingTeam.name}
        </h3>
        <div className="overflow-x-auto rounded-[16px] bg-[var(--kb-surface-elevated)]/40">
          <table className="w-full max-w-full border-collapse text-left text-xs">
            <caption className="sr-only">
              Bowling scorecard for {activeInnings.bowlingTeam.name}
            </caption>
            <thead>
              <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] text-xs font-semibold text-[var(--kb-text-muted)]">
                <th
                  scope="col"
                  className="sticky left-0 z-10 min-w-[140px] bg-[var(--kb-surface-elevated)] px-3.5 py-2.5"
                >
                  Bowler
                </th>
                <th scope="col" className="w-14 px-2.5 py-2.5 text-right">
                  O
                </th>
                <th scope="col" className="w-12 px-2.5 py-2.5 text-right">
                  M
                </th>
                <th scope="col" className="w-12 px-2.5 py-2.5 text-right">
                  R
                </th>
                <th
                  scope="col"
                  className="w-12 px-2.5 py-2.5 text-right text-[var(--kb-wicket-text)]"
                >
                  W
                </th>
                <th scope="col" className="w-16 px-2.5 py-2.5 text-right">
                  Econ
                </th>
                <th scope="col" className="hidden w-12 px-2.5 py-2.5 text-right sm:table-cell">
                  Wd
                </th>
                <th scope="col" className="hidden w-12 px-3.5 py-2.5 text-right sm:table-cell">
                  Nb
                </th>
              </tr>
            </thead>
            <tbody>
              {activeInnings.bowling.map((bw) => (
                <tr
                  key={bw.playerId}
                  className="border-b border-[var(--kb-border)]/70 transition-colors last:border-b-0 hover:bg-[var(--kb-surface-muted)]/50"
                >
                  <td className="sticky left-0 z-10 min-w-[140px] bg-[var(--kb-surface)] px-3.5 py-2.5 font-semibold text-[var(--kb-text)]">
                    {onSelectBowler ? (
                      <button
                        type="button"
                        onClick={() => onSelectBowler(bw, activeInnings)}
                        className="text-left hover:text-[var(--kb-accent-text)] hover:underline"
                      >
                        {bw.name}
                      </button>
                    ) : (
                      bw.name
                    )}
                    <span className="block text-xs font-normal text-[var(--kb-text-muted)] sm:hidden">
                      wd {bw.wides} · nb {bw.noBalls}
                    </span>
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-[var(--kb-text-muted)]">
                    {bw.overs}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-[var(--kb-text-muted)]">
                    {bw.maidens}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-[var(--kb-text)]">
                    {bw.runsConceded}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-sm font-extrabold text-[var(--kb-wicket-text)]">
                    {bw.wickets}
                  </td>
                  <td className="kb-num px-2.5 py-2.5 text-right font-mono text-[var(--kb-text-secondary)]">
                    {bw.economy.toFixed(2)}
                  </td>
                  <td className="kb-num hidden px-2.5 py-2.5 text-right font-mono text-[var(--kb-text-muted)] sm:table-cell">
                    {bw.wides}
                  </td>
                  <td className="kb-num hidden px-3.5 py-2.5 text-right font-mono text-[var(--kb-text-muted)] sm:table-cell">
                    {bw.noBalls}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fall of Wickets & Visual Partnerships */}
      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div>
          <h3 className="mb-2.5 text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
            Fall of Wickets
          </h3>
          {activeInnings.fallOfWickets.length === 0 ? (
            <p className="text-xs text-[var(--kb-text-muted)]">No wickets fallen yet.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {activeInnings.fallOfWickets.map((fow) => (
                <span
                  key={fow.seq}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--kb-wicket)]/30 bg-[var(--kb-wicket-soft)] px-2.5 py-1 text-[11px] text-[var(--kb-text)]"
                >
                  <strong className="kb-num font-mono font-bold text-[var(--kb-wicket-text)]">
                    {fow.wicketNumber}-{fow.score}
                  </strong>
                  <span className="text-[var(--kb-text-secondary)]">
                    {fow.playerName} ({fow.overs})
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <h3 className="mb-2.5 text-[11px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
            Partnerships
          </h3>
          {activeInnings.partnerships.length === 0 ? (
            <p className="text-xs text-[var(--kb-text-muted)]">No partnership data yet.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {activeInnings.partnerships.map((p) => {
                const widthPct = Math.max(8, Math.round((p.runs / maxPartnershipRuns) * 100));
                return (
                  <li
                    key={`p-${p.wicketNumber}`}
                    className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)]/60 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[var(--kb-text)]">
                        {p.wicketNumber}. {p.batter1Name} &amp; {p.batter2Name}
                        {p.isCurrent && (
                          <span className="ml-1.5 rounded bg-[var(--kb-accent-soft)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--kb-accent-text)] uppercase">
                            Current
                          </span>
                        )}
                      </span>
                      <span className="kb-num shrink-0 font-mono font-bold text-[var(--kb-text)]">
                        {p.runs} ({p.balls})
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--kb-surface-muted)]">
                      <div
                        className={`kb-bar-fill h-full w-full rounded-full ${
                          p.isCurrent ? 'bg-[var(--kb-accent)]' : 'bg-[var(--kb-four)]/75'
                        }`}
                        style={{
                          transform: `scaleX(${Math.max(0.08, Math.min(1, widthPct / 100))})`,
                        }}
                      />
                    </div>
                  </li>
                );
              })}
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
