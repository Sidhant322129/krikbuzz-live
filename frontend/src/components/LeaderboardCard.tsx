import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { LeaderboardEntry, LeaderboardUpdatedWsMessage } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { fetchLeaderboard } from '../lib/predictions';

interface LeaderboardCardProps {
  matchId: string;
  reconnectCount: number;
  lastLeaderboardUpdate: LeaderboardUpdatedWsMessage | null;
}

const FACE_TONES = ['kb-face-peach', 'kb-face-blue', 'kb-face-mint', 'kb-face-coral'] as const;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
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
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const [rankDelta, setRankDelta] = useState<Map<string, number>>(new Map());

  // FLIP animation when leaderboard rows reorder
  useLayoutEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      (document.documentElement.dataset.motion === 'off' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const nextTops = new Map<string, number>();
    for (const [id, el] of rowRefs.current.entries()) {
      const rect = el.getBoundingClientRect();
      nextTops.set(id, rect.top);
      const prevTop = prevTopsRef.current.get(id);
      if (!prefersReduced && prevTop !== undefined) {
        const deltaY = prevTop - rect.top;
        if (Math.abs(deltaY) > 1) {
          el.style.transition = 'none';
          el.style.transform = `translateY(${deltaY}px)`;
          void el.getBoundingClientRect();
          el.style.transition = 'transform var(--kb-dur-move) var(--kb-ease-out)';
          el.style.transform = 'translateY(0)';
        }
      }
    }
    prevTopsRef.current = nextTops;
  }, [entries]);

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
    <article
      aria-labelledby="leaderboard-heading"
      className="kb-card kb-animate-enter p-6"
      style={{ animationDelay: '220ms' }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="leaderboard-heading"
          className="text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)]"
        >
          Leaderboard
        </h2>
        <span className="kb-num rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-secondary)]">
          Cycle #{cycleNumber}
        </span>
      </div>

      {loading && entries.length === 0 ? (
        <div className="mt-4 flex flex-col gap-2.5">
          <div className="kb-skeleton h-9 w-full rounded-full" />
          <div className="kb-skeleton h-9 w-full rounded-full" />
          <div className="kb-skeleton h-9 w-full rounded-full" />
        </div>
      ) : error ? (
        <p className="mt-4 text-xs font-semibold text-[var(--kb-danger)]" role="alert">
          {error}
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-4 rounded-[14px] bg-[var(--kb-surface-elevated)] px-3.5 py-5 text-center text-[12px] text-[var(--kb-text-muted)]">
          No settled predictions yet. Predict the next over to appear here.
        </p>
      ) : (
        <div className="mt-2 divide-y divide-[var(--kb-border)]">
          {entries.slice(0, 6).map((entry, idx) => {
            const isMe = user?.id === entry.userId;
            const delta = rankDelta.get(entry.userId) ?? 0;
            const rankLabel = String(entry.rank).padStart(2, '0');
            return (
              <div
                key={entry.userId}
                ref={(el) => {
                  if (el) rowRefs.current.set(entry.userId, el);
                  else rowRefs.current.delete(entry.userId);
                }}
                className={`flex items-center justify-between gap-2 py-3.5 first:pt-3 last:pb-0 ${
                  isMe ? 'rounded-[12px] bg-[var(--kb-accent-soft)]/70 px-2' : ''
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <small className="kb-num w-5 shrink-0 text-[12px] text-[var(--kb-text-muted)]">
                    {rankLabel}
                  </small>
                  <span
                    aria-hidden="true"
                    className={`${FACE_TONES[idx % FACE_TONES.length]} flex h-[31px] w-[31px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold`}
                  >
                    {getInitials(entry.displayName)}
                  </span>
                  <span className="truncate text-[14px] font-bold text-[var(--kb-text)]">
                    {entry.displayName}
                    {isMe && (
                      <span className="ml-1.5 rounded-full bg-[var(--kb-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--kb-accent-ink)]">
                        You
                      </span>
                    )}
                  </span>
                  {delta > 0 && (
                    <ArrowUp
                      className="h-3.5 w-3.5 shrink-0 text-[var(--kb-accent-text)]"
                      aria-label={`Moved up ${delta}`}
                    />
                  )}
                  {delta < 0 && (
                    <ArrowDown
                      className="h-3.5 w-3.5 shrink-0 text-[var(--kb-wicket-text)]"
                      aria-label={`Moved down ${Math.abs(delta)}`}
                    />
                  )}
                </div>
                <b className="kb-num shrink-0 text-[14px] font-bold text-[var(--kb-text)]">
                  {entry.totalPoints}{' '}
                  <small className="text-[12px] font-normal text-[var(--kb-text-muted)]">pts</small>
                </b>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
