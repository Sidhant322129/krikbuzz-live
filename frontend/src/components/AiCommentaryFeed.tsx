import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, RefreshCw, Sparkles } from 'lucide-react';
import type {
  CommentaryItem,
  CommentaryListResponse,
  CommentaryReadyWsMessage,
} from '@krikbuzz/shared';

interface AiCommentaryFeedProps {
  matchId: string;
  reconnectCount: number;
  lastCommentaryReady: CommentaryReadyWsMessage | null;
}

export function AiCommentaryFeed({
  matchId,
  reconnectCount,
  lastCommentaryReady,
}: AiCommentaryFeedProps) {
  const [items, setItems] = useState<CommentaryItem[]>([]);
  const [cycleId, setCycleId] = useState<string | null>(null);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Generation guard prevents stale HTTP responses from overwriting newer state.
  const reqIdRef = useRef(0);

  const loadLatest = useCallback(
    async (signal?: AbortSignal) => {
      const myReqId = ++reqIdRef.current;
      try {
        const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/commentary?limit=12`, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal,
        });
        if (!res.ok) throw new Error(`Commentary unavailable (HTTP ${res.status})`);
        const data = (await res.json()) as CommentaryListResponse;
        if (signal?.aborted || reqIdRef.current !== myReqId) return;

        setCycleId((prevCycle) => {
          if (prevCycle && data.cycleId && prevCycle !== data.cycleId) {
            // New match cycle rolled over: replace prior cycle items cleanly.
            setItems(data.items);
            setNextBeforeSeq(data.nextBeforeSeq);
            return data.cycleId;
          }
          setItems((prev) => {
            const byKey = new Map<string, CommentaryItem>();
            for (const item of prev) byKey.set(`${item.cycleId}:${item.seq}`, item);
            for (const item of data.items) byKey.set(`${item.cycleId}:${item.seq}`, item);
            return [...byKey.values()].sort((a, b) => b.seq - a.seq);
          });
          setNextBeforeSeq((prevBefore) =>
            prevBefore !== null && data.nextBeforeSeq !== null
              ? Math.min(prevBefore, data.nextBeforeSeq)
              : (prevBefore ?? data.nextBeforeSeq),
          );
          return data.cycleId;
        });
        setError(null);
      } catch (err) {
        if (signal?.aborted || reqIdRef.current !== myReqId) return;
        setError(err instanceof Error ? err.message : 'Unable to load commentary.');
      } finally {
        if (!signal?.aborted && reqIdRef.current === myReqId) setLoading(false);
      }
    },
    [matchId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLatest(controller.signal);
    return () => controller.abort();
  }, [loadLatest, reconnectCount]);

  // Patch live commentary_ready updates in place without refetching the whole feed on every ball.
  useEffect(() => {
    if (!lastCommentaryReady || lastCommentaryReady.matchId !== matchId) return;
    if (cycleId && lastCommentaryReady.cycleId !== cycleId) return;

    setItems((prev) => {
      const idx = prev.findIndex(
        (i) => i.cycleId === lastCommentaryReady.cycleId && i.seq === lastCommentaryReady.seq,
      );
      if (idx >= 0) {
        const existing = prev[idx]!;
        // Never let a late fallback replace a verified AI commentary item.
        if (existing.source === 'ai' && lastCommentaryReady.source === 'fallback') {
          return prev;
        }
        const next = [...prev];
        next[idx] = {
          ...existing,
          text: lastCommentaryReady.text,
          source: lastCommentaryReady.source,
          status: lastCommentaryReady.source === 'ai' ? 'generated' : 'fallback',
        };
        return next;
      }
      return prev;
    });
  }, [lastCommentaryReady, matchId, cycleId]);

  const handleLoadMore = async () => {
    if (!nextBeforeSeq || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/commentary?limit=12&beforeSeq=${nextBeforeSeq}`,
        { headers: { Accept: 'application/json' }, cache: 'no-store' },
      );
      if (!res.ok) throw new Error(`Unable to load earlier commentary (HTTP ${res.status})`);
      const data = (await res.json()) as CommentaryListResponse;
      setItems((prev) => {
        const byKey = new Map<string, CommentaryItem>();
        for (const item of prev) byKey.set(`${item.cycleId}:${item.seq}`, item);
        for (const item of data.items) byKey.set(`${item.cycleId}:${item.seq}`, item);
        return [...byKey.values()].sort((a, b) => b.seq - a.seq);
      });
      setNextBeforeSeq(data.nextBeforeSeq);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load earlier commentary.');
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section
      aria-labelledby="commentary-heading"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] pb-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Ball-by-Ball Commentary
          </p>
          <h2 id="commentary-heading" className="mt-0.5 text-lg font-bold text-[var(--kb-text)]">
            Live Match Feed
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--kb-text-muted)]">
            AI &amp; fallback labeled
          </span>
          <button
            type="button"
            onClick={() => void loadLatest()}
            aria-label="Refresh commentary"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:border-[var(--kb-accent)] hover:text-[var(--kb-text)]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-xs font-medium text-[var(--kb-danger)]">
          {error}
        </p>
      )}

      <div className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1" aria-live="polite">
        {loading && items.length === 0 ? (
          <p className="text-sm text-[var(--kb-text-muted)]">Loading commentary…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-[var(--kb-text-muted)]">
            No deliveries recorded yet in this cycle.
          </p>
        ) : (
          items.map((item) => (
            <div
              key={`${item.cycleId}:${item.seq}`}
              className={`rounded-xl border px-3 py-2.5 text-xs sm:text-sm ${
                item.isWicket
                  ? 'border-[var(--kb-danger)]/40 bg-[var(--kb-danger-soft)]'
                  : item.boundaryType === 'six' || item.boundaryType === 'four'
                    ? 'border-[var(--kb-accent)]/40 bg-[var(--kb-accent-soft)]'
                    : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold text-[var(--kb-text)]">
                  I{item.inningsNumber} · {item.overNumber}.{item.legalBallCount} (seq #{item.seq})
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--kb-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
                  <Bot className="h-3 w-3" aria-hidden="true" />
                  {item.source === 'ai' ? 'AI' : 'Fallback'}
                </span>
              </div>
              <p className="mt-1 leading-relaxed text-[var(--kb-text)]">{item.text}</p>
            </div>
          ))
        )}

        {nextBeforeSeq && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            className="mx-auto mt-1 rounded-full border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3 py-1 text-[11px] font-semibold text-[var(--kb-text-muted)] hover:border-[var(--kb-accent)]"
          >
            {loadingMore ? 'Loading…' : 'Load earlier commentary'}
          </button>
        )}
      </div>
    </section>
  );
}
