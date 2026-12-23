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
    // Reset rank history on demo cycle rollover so rank movement arrows never mix across cycles.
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
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
            Live Standings
          </p>
          <h2 id="leaderboard-heading" className="mt-1 text-lg font-bold text-[var(--kb-text)]">
            Match Leaderboard
          </h2>
        </div>
        <span className="rounded-full bg-[var(--kb-surface-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kb-text-muted)]">
          Cycle #{cycleNumber}
        </span>
      </div>

      {loading && entries.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--kb-text-muted)]">Loading leaderboard…</p>
      ) : error ? (
        <p className="mt-4 text-sm text-[var(--kb-danger)]" role="alert">
          {error}
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--kb-text-muted)]">
          No settled predictions yet in this cycle. Predict the next over to appear here.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          {entries.length >= 3 && (
            <div
              className="mb-3 grid grid-cols-3 gap-2 text-center text-[11px]"
              aria-label="Top three predictors"
            >
              {entries.slice(0, 3).map((top) => (
                <div
                  key={`top-${top.userId}`}
                  className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2 py-2"
                >
                  <p className="font-mono text-[10px] font-bold text-[var(--kb-accent)]">
                    #{top.rank}
                  </p>
                  <p className="truncate font-semibold text-[var(--kb-text)]">{top.displayName}</p>
                  <p className="font-mono text-[10px] text-[var(--kb-text-muted)]">
                    {top.totalPoints} pts
                  </p>
                </div>
              ))}
            </div>
          )}
          <table className="w-full min-w-[280px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--kb-border)] text-[11px] font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
                <th className="py-2 pr-2">#</th>
                <th className="py-2 pr-2">Fan</th>
                <th className="py-2 px-2 text-right">Pts</th>
                <th className="py-2 px-2 text-right">Exact</th>
                <th className="py-2 pl-2 text-right">Acc</th>
              </tr>
            </thead>
            <tbody>
              {entries.slice(0, 20).map((entry) => {
                const isMe = user?.id === entry.userId;
                const delta = rankDelta.get(entry.userId) ?? 0;
                return (
                  <tr
                    key={entry.userId}
                    className={`border-b border-[var(--kb-border)]/60 last:border-b-0 ${
                      isMe ? 'bg-[var(--kb-accent-soft)] font-semibold' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-2 font-mono text-[var(--kb-text)]">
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
                            className="h-3 w-3 text-[var(--kb-danger)]"
                            aria-label={`Moved down ${Math.abs(delta)}`}
                          />
                        )}
                      </span>
                    </td>
                    <td className="max-w-[140px] truncate py-2.5 pr-2 text-[var(--kb-text)]">
                      {entry.displayName}
                      {isMe && (
                        <span className="ml-1.5 text-[10px] font-semibold text-[var(--kb-accent)] uppercase">
                          You
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono font-bold text-[var(--kb-text)]">
                      {entry.totalPoints}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[var(--kb-text-muted)]">
                      {entry.exactPredictions}/{entry.settledPredictions}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono text-[var(--kb-text-muted)]">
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
