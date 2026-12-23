import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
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

function getOutcomeBadge(item: CommentaryItem): { text: string; className: string } {
  if (item.isWicket) {
    return {
      text: 'W',
      className: 'bg-[var(--kb-wicket)] text-white border-[var(--kb-wicket)] font-extrabold',
    };
  }
  if (item.boundaryType === 'six' || item.totalRuns === 6) {
    return {
      text: '6',
      className: 'bg-[var(--kb-six)] text-[#080D16] border-[var(--kb-six)] font-extrabold',
    };
  }
  if (item.boundaryType === 'four' || item.totalRuns === 4) {
    return {
      text: '4',
      className: 'bg-[var(--kb-four)] text-[#080D16] border-[var(--kb-four)] font-extrabold',
    };
  }
  if (item.totalRuns === 0) {
    return {
      text: '•',
      className:
        'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] border-[var(--kb-border)] font-bold',
    };
  }
  return {
    text: String(item.totalRuns),
    className:
      'bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] border-[var(--kb-border-strong)] font-bold',
  };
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

  useEffect(() => {
    if (!lastCommentaryReady || lastCommentaryReady.matchId !== matchId) return;
    if (cycleId && lastCommentaryReady.cycleId !== cycleId) return;

    setItems((prev) => {
      const idx = prev.findIndex(
        (i) => i.cycleId === lastCommentaryReady.cycleId && i.seq === lastCommentaryReady.seq,
      );
      if (idx >= 0) {
        const existing = prev[idx]!;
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
      className="flex flex-col rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-[var(--kb-shadow-sm)] sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] pb-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 id="commentary-heading" className="text-base font-bold text-[var(--kb-text)]">
              Live Match Feed
            </h2>
            <p className="text-[11px] text-[var(--kb-text-muted)]">
              Ball-by-ball commentary · AI &amp; fallback honestly labeled
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadLatest()}
          aria-label="Refresh commentary"
          title="Refresh commentary"
          className="kb-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-2.5 text-xs font-medium text-[var(--kb-danger)]">
          {error}
        </p>
      )}

      <div
        className="kb-scroll mt-3.5 flex max-h-[460px] flex-col gap-2 overflow-y-auto pr-1"
        aria-live="polite"
      >
        {loading && items.length === 0 ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="kb-skeleton h-16 rounded-xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--kb-text-muted)]">
            No deliveries recorded yet in this cycle.
          </p>
        ) : (
          items.map((item, idx) => {
            const prevItem = items[idx - 1];
            const showOverHeader =
              prevItem &&
              (prevItem.overNumber !== item.overNumber ||
                prevItem.inningsNumber !== item.inningsNumber);
            const outcome = getOutcomeBadge(item);
            return (
              <Fragment key={`${item.cycleId}:${item.seq}`}>
                {showOverHeader && (
                  <div className="my-1 flex items-center gap-2 text-[10px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                    <span className="h-px flex-1 bg-[var(--kb-border)]" aria-hidden="true" />
                    <span>
                      Innings {item.inningsNumber} · Over {item.overNumber + 1}
                    </span>
                    <span className="h-px flex-1 bg-[var(--kb-border)]" aria-hidden="true" />
                  </div>
                )}
                <div
                  className={`kb-animate-enter flex items-start gap-3 rounded-xl border px-3 py-2.5 text-xs transition-colors sm:text-sm ${
                    item.isWicket
                      ? 'border-[var(--kb-wicket)]/35 bg-[var(--kb-wicket-soft)]'
                      : item.boundaryType === 'six'
                        ? 'border-[var(--kb-six)]/35 bg-[var(--kb-six-soft)]'
                        : item.boundaryType === 'four'
                          ? 'border-[var(--kb-four)]/35 bg-[var(--kb-four-soft)]'
                          : 'border-[var(--kb-border)]/70 bg-[var(--kb-surface-elevated)]/60'
                  }`}
                >
                  <span
                    className={`kb-num mt-0.5 inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg border text-xs ${outcome.className}`}
                  >
                    {outcome.text}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="kb-num font-mono text-[11px] font-bold text-[var(--kb-text-secondary)]">
                        I{item.inningsNumber} · {item.overNumber}.{item.legalBallCount}{' '}
                        <span className="font-normal text-[var(--kb-text-muted)]">
                          (seq #{item.seq})
                        </span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-bold tracking-wide uppercase ${
                          item.source === 'ai'
                            ? 'bg-[var(--kb-blue-soft)] text-[var(--kb-blue)]'
                            : 'bg-[var(--kb-surface)] text-[var(--kb-text-muted)]'
                        }`}
                      >
                        <Bot className="h-2.5 w-2.5" aria-hidden="true" />
                        {item.source === 'ai' ? 'AI' : 'Fallback'}
                      </span>
                    </div>
                    <p className="mt-1 leading-relaxed text-[var(--kb-text)]">{item.text}</p>
                  </div>
                </div>
              </Fragment>
            );
          })
        )}

        {nextBeforeSeq && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            className="kb-press mx-auto mt-1.5 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3.5 py-1.5 text-[11px] font-bold text-[var(--kb-text-secondary)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]"
          >
            {loadingMore ? 'Loading…' : 'Load earlier commentary'}
          </button>
        )}
      </div>
    </section>
  );
}
