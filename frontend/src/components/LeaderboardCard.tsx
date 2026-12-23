import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Trophy } from 'lucide-react';
import type { LeaderboardEntry, LeaderboardUpdatedWsMessage } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { fetchLeaderboard } from '../lib/predictions';

interface LeaderboardCardProps {
  matchId: string;
  reconnectCount: number;
  lastLeaderboardUpdate: LeaderboardUpdatedWsMessage | null;
}

const PODIUM_STYLES = [
  'border-[var(--kb-six)]/45 bg-[var(--kb-six-soft)]',
  'border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)]',
  'border-[var(--kb-four)]/35 bg-[var(--kb-four-soft)]',
];

export function LeaderboardCard({
  matchId,
  reconnectCount,
  lastLeaderboardUpdate,
}: LeaderboardCardProps) {
  const { user } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [cycleNumber, setCycleNumber] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const prevCycleRef = useRef<number>(1);
  const prevRanksRef = useRef<Map<string, number>>(new Map());
  const [rankDelta, setRankDelta] = useState<Map<string, number>>(new Map());

  const applyEntries = (next: LeaderboardEntry[], nextCycle: number) => {
    if (prevCycleRef.current !== nextCycle) {
      prevRanksRef.current = new Map();
      prevCycleRef.current = nextCycle;
    }
    const deltas = new Map<string, number>();
    for (const entry of next) {
      const prev = prevRanksRef.current.get(entry.userId);
      if (prev !== undefined && prev !== entry.rank) {
        deltas.set(entry.userId, prev - entry.rank);
      }
    }
    const nextPrev = new Map<string, number>();
    for (const entry of next) nextPrev.set(entry.userId, entry.rank);
    prevRanksRef.current = nextPrev;
    setRankDelta(deltas);
    setEntries(next);
    setCycleNumber(nextCycle);
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetchLeaderboard(matchId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        applyEntries(res.leaderboard, res.cycleNumber);
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load leaderboard');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [matchId, reconnectCount]);

  useEffect(() => {
    if (!lastLeaderboardUpdate) return;
    applyEntries(lastLeaderboardUpdate.leaderboard, lastLeaderboardUpdate.cycleNumber);
  }, [lastLeaderboardUpdate]);

  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-[var(--kb-shadow-sm)] sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] pb-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--kb-six-soft)] text-[var(--kb-six)]">
            <Trophy className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 id="leaderboard-heading" className="text-base font-bold text-[var(--kb-text)]">
              Match Leaderboard
            </h2>
            <p className="text-[11px] text-[var(--kb-text-muted)]">Live fan prediction standings</p>
          </div>
        </div>
        <span className="kb-num rounded-md border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] px-2 py-0.5 text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">
          Cycle #{cycleNumber}
        </span>
      </div>

      {loading && entries.length === 0 ? (
        <div className="mt-4 flex flex-col gap-2">
          <div className="kb-skeleton h-10 w-full rounded-lg" />
          <div className="kb-skeleton h-10 w-full rounded-lg" />
        </div>
      ) : error ? (
        <p className="mt-4 text-xs font-medium text-[var(--kb-danger)]" role="alert">
          {error}
        </p>
      ) : entries.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)]/50 px-4 py-6 text-center">
          <p className="text-xs font-medium text-[var(--kb-text-muted)]">
            No settled predictions yet in this cycle. Predict the next over to climb the podium.
          </p>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          {entries.length >= 3 && (
            <div
              className="mb-3.5 grid grid-cols-3 gap-2 text-center text-[11px]"
              aria-label="Top three predictors"
            >
              {entries.slice(0, 3).map((top, idx) => (
                <div
                  key={`top-${top.userId}`}
                  className={`rounded-xl border px-2 py-2.5 ${PODIUM_STYLES[idx] ?? ''}`}
                >
                  <p className="kb-num font-mono text-[10px] font-extrabold text-[var(--kb-text)]">
                    #{top.rank}
                  </p>
                  <p className="mt-0.5 truncate font-bold text-[var(--kb-text)]">
                    {top.displayName}
                  </p>
                  <p className="kb-num font-mono text-[10px] font-semibold text-[var(--kb-text-secondary)]">
                    {top.totalPoints} pts
                  </p>
                </div>
              ))}
            </div>
          )}
          <table className="w-full min-w-[260px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--kb-border)] text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                <th className="py-2 pr-2">#</th>
                <th className="py-2 pr-2">Fan</th>
                <th className="py-2 px-2 text-right">Pts</th>
                <th className="py-2 px-2 text-right">Exact</th>
                <th className="py-2 pl-2 text-right">Acc</th>
              </tr>
            </thead>
            <tbody>
              {entries.slice(0, 15).map((entry) => {
                const isMe = user?.id === entry.userId;
                const delta = rankDelta.get(entry.userId) ?? 0;
                return (
                  <tr
                    key={entry.userId}
                    className={`border-b border-[var(--kb-border)]/60 transition-colors last:border-b-0 ${
                      isMe ? 'bg-[var(--kb-accent-soft)] font-semibold' : ''
                    }`}
                  >
                    <td className="kb-num py-2 pr-2 font-mono text-[var(--kb-text)]">
                      <span className="inline-flex items-center gap-1">
                        {entry.rank}
                        {delta > 0 && (
                          <ArrowUp
                            className="h-3 w-3 text-[var(--kb-accent)]"
                            aria-label={`Moved up ${delta}`}
                          />
                        )}
                        {delta < 0 && (
                          <ArrowDown
                            className="h-3 w-3 text-[var(--kb-wicket)]"
                            aria-label={`Moved down ${Math.abs(delta)}`}
                          />
                        )}
                      </span>
                    </td>
                    <td className="max-w-[130px] truncate py-2 pr-2 font-medium text-[var(--kb-text)]">
                      {entry.displayName}
                      {isMe && (
                        <span className="ml-1.5 rounded bg-[var(--kb-accent)] px-1 py-0.5 text-[9px] font-bold text-[#080D16] uppercase">
                          You
                        </span>
                      )}
                    </td>
                    <td className="kb-num py-2 px-2 text-right font-mono font-extrabold text-[var(--kb-text)]">
                      {entry.totalPoints}
                    </td>
                    <td className="kb-num py-2 px-2 text-right font-mono text-[var(--kb-text-muted)]">
                      {entry.exactPredictions}/{entry.settledPredictions}
                    </td>
                    <td className="kb-num py-2 pl-2 text-right font-mono text-[var(--kb-text-muted)]">
                      {entry.accuracyPercentage}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
