import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bot, RefreshCw } from 'lucide-react';
import type {
  CommentaryItem,
  CommentaryListResponse,
  CommentaryReadyWsMessage,
} from '@krikbuzz/shared';

interface AiCommentaryFeedProps {
  matchId: string;
  reconnectCount: number;
  lastCommentaryReady: CommentaryReadyWsMessage | null;
  latestSeq?: number;
  currentCycleId?: string | null;
  compactLimit?: number;
  fullPage?: boolean;
  externalFilter?: 'all' | 'wickets' | 'boundaries' | 'sixes' | 'ai';
  onFilterChange?: (filter: 'all' | 'wickets' | 'boundaries' | 'sixes' | 'ai') => void;
  targetSeq?: number | null;
  onClearTargetSeq?: () => void;
  motionReduced?: boolean;
  lowDataMode?: boolean;
  headerAction?: ReactNode;
}

const LIVE_REFETCH_THROTTLE_MS = 1000;
const LOW_DATA_REFETCH_THROTTLE_MS = 6000;

/** Removes redundant leading "over.ball: " prefix from legacy fallback commentary rows. */
function formatDisplayCommentary(item: CommentaryItem): string {
  if (item.source !== 'fallback') return item.text;
  const ballLabel = `${item.overNumber}.${item.legalBallCount}`;
  const escaped = ballLabel.replace('.', '\\.');
  return item.text.replace(new RegExp(`^((?:Free hit!\\s*)?)${escaped}:\\s*`, 'i'), '$1');
}

function getOutcomeBadge(item: CommentaryItem): { text: string; className: string } {
  if (item.isWicket) {
    return {
      text: 'W',
      className: 'rounded-lg bg-[var(--kb-wicket)] text-[var(--kb-wicket-ink)] font-extrabold',
    };
  }
  if (item.boundaryType === 'six' || item.totalRuns === 6) {
    return {
      text: '6',
      className: 'rounded-full bg-[var(--kb-six)] text-[var(--kb-six-ink)] font-extrabold',
    };
  }
  if (item.boundaryType === 'four' || item.totalRuns === 4) {
    return {
      text: '4',
      className: 'rounded-full bg-[var(--kb-four)] text-[var(--kb-four-ink)] font-extrabold',
    };
  }
  if (item.totalRuns === 0) {
    return {
      text: '•',
      className:
        'rounded-full bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)] font-bold',
    };
  }
  return {
    text: String(item.totalRuns),
    className: 'rounded-full bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] font-bold',
  };
}

export function AiCommentaryFeed({
  matchId,
  reconnectCount,
  lastCommentaryReady,
  latestSeq,
  currentCycleId,
  compactLimit,
  fullPage = false,
  externalFilter,
  onFilterChange,
  targetSeq = null,
  onClearTargetSeq,
  motionReduced = false,
  lowDataMode = false,
  headerAction,
}: AiCommentaryFeedProps) {
  const refetchThrottleMs = lowDataMode ? LOW_DATA_REFETCH_THROTTLE_MS : LIVE_REFETCH_THROTTLE_MS;
  const [items, setItems] = useState<CommentaryItem[]>([]);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localFilter, setLocalFilter] = useState<'all' | 'wickets' | 'boundaries' | 'sixes' | 'ai'>(
    'all',
  );
  const filter = externalFilter ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const [collapsedOvers, setCollapsedOvers] = useState<Set<string>>(() => new Set());
  const [animatedKeys, setAnimatedKeys] = useState<Set<string>>(() => new Set());
  const [targetedItem, setTargetedItem] = useState<CommentaryItem | null>(null);
  const [targetLookupState, setTargetLookupState] = useState<
    'idle' | 'loading' | 'found' | 'unavailable'
  >('idle');
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const cycleIdRef = useRef<string | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);
  const lastFetchAtRef = useRef(0);
  const pendingRefetchRef = useRef(false);
  const throttleTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const targetAbortRef = useRef<AbortController | null>(null);
  const targetLookupKeyRef = useRef<string | null>(null);
  const scrolledTargetKeyRef = useRef<string | null>(null);
  const highestSeqRef = useRef(0);
  const targetRowBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (throttleTimerRef.current !== null) {
        window.clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      abortRef.current?.abort();
      targetAbortRef.current?.abort();
    };
  }, [matchId]);

  const applyResponse = useCallback((data: CommentaryListResponse, mode: 'latest' | 'more') => {
    const cycleChanged =
      cycleIdRef.current !== null && data.cycleId !== null && cycleIdRef.current !== data.cycleId;

    if (cycleChanged) {
      seenKeysRef.current = new Set();
      highestSeqRef.current = 0;
      setAnimatedKeys(new Set());
    }

    if (data.cycleId !== null) {
      cycleIdRef.current = data.cycleId;
    }

    const newlyArrived = new Set<string>();
    const isLiveUpdate = hasLoadedOnceRef.current && !cycleChanged && mode === 'latest';

    for (const item of data.items) {
      const key = `${item.cycleId}:${item.seq}`;
      if (!seenKeysRef.current.has(key)) {
        seenKeysRef.current.add(key);
        if (isLiveUpdate) {
          newlyArrived.add(key);
        }
      }
      if (item.seq > highestSeqRef.current) {
        highestSeqRef.current = item.seq;
      }
    }

    hasLoadedOnceRef.current = true;
    setHasLoadedOnce(true);

    if (newlyArrived.size > 0) {
      setAnimatedKeys((prev) => {
        const next = new Set(prev);
        for (const k of newlyArrived) next.add(k);
        // Keep bounded memory.
        if (next.size > 60) {
          const arr = [...next];
          return new Set(arr.slice(arr.length - 60));
        }
        return next;
      });
    }

    if (cycleChanged) {
      const sorted = [...data.items].sort((a, b) => b.seq - a.seq);
      setItems(sorted);
      setNextBeforeSeq(data.nextBeforeSeq);
      setTargetedItem(null);
      setTargetLookupState('idle');
      setHighlightedSeq(null);
      targetLookupKeyRef.current = null;
      scrolledTargetKeyRef.current = null;
      return;
    }

    setItems((prev) => {
      const byKey = new Map<string, CommentaryItem>();
      for (const item of prev) {
        if (!data.cycleId || item.cycleId === data.cycleId) {
          byKey.set(`${item.cycleId}:${item.seq}`, item);
        }
      }
      for (const item of data.items) {
        const key = `${item.cycleId}:${item.seq}`;
        const existing = byKey.get(key);
        if (existing && existing.source === 'ai' && item.source === 'fallback') {
          continue;
        }
        byKey.set(key, item);
      }
      return [...byKey.values()].sort((a, b) => b.seq - a.seq);
    });

    if (mode === 'more') {
      setNextBeforeSeq(data.nextBeforeSeq);
    } else {
      setNextBeforeSeq((prevBefore) =>
        prevBefore !== null && data.nextBeforeSeq !== null
          ? Math.min(prevBefore, data.nextBeforeSeq)
          : (prevBefore ?? data.nextBeforeSeq),
      );
    }
  }, []);

  const loadLatest = useCallback(async () => {
    if (inFlightRef.current) {
      pendingRefetchRef.current = true;
      return;
    }

    inFlightRef.current = true;
    lastFetchAtRef.current = Date.now();
    pendingRefetchRef.current = false;

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/commentary?limit=12`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Commentary unavailable (HTTP ${res.status})`);
      const data = (await res.json()) as CommentaryListResponse;
      if (!mountedRef.current || controller.signal.aborted) return;

      applyResponse(data, 'latest');
      setError(null);
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to load commentary.');
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
        if (pendingRefetchRef.current) {
          pendingRefetchRef.current = false;
          const elapsed = Date.now() - lastFetchAtRef.current;
          const delay = Math.max(0, refetchThrottleMs - elapsed);
          if (throttleTimerRef.current !== null) {
            window.clearTimeout(throttleTimerRef.current);
          }
          throttleTimerRef.current = window.setTimeout(() => {
            throttleTimerRef.current = null;
            if (mountedRef.current) void loadLatest();
          }, delay);
        }
      }
    }
  }, [matchId, applyResponse, refetchThrottleMs]);

  const scheduleThrottledRefetch = useCallback(() => {
    if (inFlightRef.current) {
      pendingRefetchRef.current = true;
      return;
    }
    const elapsed = Date.now() - lastFetchAtRef.current;
    if (elapsed >= refetchThrottleMs) {
      void loadLatest();
      return;
    }
    if (throttleTimerRef.current !== null) return;
    throttleTimerRef.current = window.setTimeout(() => {
      throttleTimerRef.current = null;
      if (mountedRef.current) void loadLatest();
    }, refetchThrottleMs - elapsed);
  }, [loadLatest, refetchThrottleMs]);

  // Initial load and reconnect refresh.
  useEffect(() => {
    void loadLatest();
  }, [loadLatest, reconnectCount]);

  // Reset & reload when the match cycle changes.
  useEffect(() => {
    if (!currentCycleId) return;
    if (cycleIdRef.current && cycleIdRef.current !== currentCycleId) {
      cycleIdRef.current = currentCycleId;
      seenKeysRef.current = new Set();
      highestSeqRef.current = 0;
      setAnimatedKeys(new Set());
      setItems([]);
      setNextBeforeSeq(null);
      setLoading(true);
      scheduleThrottledRefetch();
    }
  }, [currentCycleId, scheduleThrottledRefetch]);

  // Refetch live when new deliveries arrive past the highest commentary seq we have.
  useEffect(() => {
    if (!latestSeq || latestSeq <= 0) return;
    if (!hasLoadedOnceRef.current) return;
    if (latestSeq > highestSeqRef.current) {
      scheduleThrottledRefetch();
    }
  }, [latestSeq, scheduleThrottledRefetch]);

  // Handle commentary_ready events: update existing entry in-place, OR trigger a throttled
  // refetch when the seq is unseen or belongs to a new cycle.
  useEffect(() => {
    if (!lastCommentaryReady || lastCommentaryReady.matchId !== matchId) return;

    if (cycleIdRef.current && lastCommentaryReady.cycleId !== cycleIdRef.current) {
      scheduleThrottledRefetch();
      return;
    }

    const key = `${lastCommentaryReady.cycleId}:${lastCommentaryReady.seq}`;

    setTargetedItem((prev) => {
      if (!prev || `${prev.cycleId}:${prev.seq}` !== key) return prev;
      if (prev.source === 'ai' && lastCommentaryReady.source === 'fallback') return prev;
      return {
        ...prev,
        text: lastCommentaryReady.text,
        source: lastCommentaryReady.source,
        status: lastCommentaryReady.source === 'ai' ? 'generated' : 'fallback',
      };
    });

    if (!seenKeysRef.current.has(key)) {
      scheduleThrottledRefetch();
      return;
    }

    setItems((prev) => {
      const idx = prev.findIndex((i) => `${i.cycleId}:${i.seq}` === key);
      if (idx < 0) {
        return prev;
      }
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
    });
  }, [lastCommentaryReady, matchId, scheduleThrottledRefetch]);

  // Bounded single-request locator for deep-linked commentary sequence (?seq=N).
  useEffect(() => {
    if (targetSeq === null) {
      targetAbortRef.current?.abort();
      setTargetedItem(null);
      setTargetLookupState('idle');
      setHighlightedSeq(null);
      targetLookupKeyRef.current = null;
      scrolledTargetKeyRef.current = null;
      return;
    }

    if (!hasLoadedOnce) return;

    const existingInList = items.find((item) => item.seq === targetSeq);
    if (existingInList) {
      targetAbortRef.current?.abort();
      setTargetedItem(null);
      setTargetLookupState('found');
      setHighlightedSeq(targetSeq);
      setExpandedSeq(targetSeq);
      const overKey = `${existingInList.cycleId}:I${existingInList.inningsNumber}:O${existingInList.overNumber}`;
      setCollapsedOvers((prev) => {
        if (!prev.has(overKey)) return prev;
        const next = new Set(prev);
        next.delete(overKey);
        return next;
      });
      return;
    }

    const activeCycle = cycleIdRef.current ?? currentCycleId ?? 'unknown';
    const lookupKey = `${matchId}:${activeCycle}:${targetSeq}`;
    if (targetLookupKeyRef.current === lookupKey) return;
    targetLookupKeyRef.current = lookupKey;

    targetAbortRef.current?.abort();
    const controller = new AbortController();
    targetAbortRef.current = controller;
    setTargetLookupState('loading');
    setTargetedItem(null);
    setHighlightedSeq(null);

    // One bounded request (limit=1, beforeSeq=targetSeq+1) returns seq=targetSeq iff it exists in the current cycle.
    fetch(
      `/api/matches/${encodeURIComponent(matchId)}/commentary?limit=1&beforeSeq=${targetSeq + 1}`,
      { headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal },
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as CommentaryListResponse;
      })
      .then((data) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        const exact = data.items.find(
          (item) =>
            item.seq === targetSeq &&
            (!data.cycleId || item.cycleId === data.cycleId) &&
            (!cycleIdRef.current || item.cycleId === cycleIdRef.current),
        );
        if (!exact) {
          setTargetedItem(null);
          setTargetLookupState('unavailable');
          return;
        }
        setTargetedItem(exact);
        setTargetLookupState('found');
        setExpandedSeq(exact.seq);
        setHighlightedSeq(exact.seq);
      })
      .catch(() => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setTargetedItem(null);
        setTargetLookupState('unavailable');
      });
  }, [targetSeq, hasLoadedOnce, items, matchId, currentCycleId]);

  // Scroll & focus the located delivery once rendered (honoring reduced-motion preferences).
  useEffect(() => {
    if (targetSeq === null || highlightedSeq !== targetSeq || targetLookupState !== 'found') {
      return;
    }
    const activeCycle = cycleIdRef.current ?? currentCycleId ?? 'unknown';
    const scrollKey = `${matchId}:${activeCycle}:${targetSeq}`;
    if (scrolledTargetKeyRef.current === scrollKey) return;

    const btn = targetRowBtnRef.current;
    if (!btn) return;
    scrolledTargetKeyRef.current = scrollKey;

    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const prefersReduced =
        motionReduced ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const container = document.getElementById(`delivery-seq-${targetSeq}`) ?? btn;
      if (typeof container.scrollIntoView === 'function') {
        container.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'center',
        });
      }
      btn.focus({ preventScroll: true });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [
    targetSeq,
    highlightedSeq,
    targetLookupState,
    items,
    targetedItem,
    matchId,
    currentCycleId,
    motionReduced,
  ]);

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
      if (!mountedRef.current) return;
      applyResponse(data, 'more');
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load earlier commentary.');
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  const matchesActiveFilter = (item: CommentaryItem): boolean => {
    if (filter === 'wickets') return item.isWicket;
    if (filter === 'sixes') return item.boundaryType === 'six' || item.totalRuns === 6;
    if (filter === 'boundaries') {
      return (
        item.boundaryType === 'four' ||
        item.boundaryType === 'six' ||
        item.totalRuns === 4 ||
        item.totalRuns === 6
      );
    }
    if (filter === 'ai') return item.source === 'ai';
    return true;
  };

  // Temporarily reveal the targeted delivery even when excluded by the active filter.
  const filteredAll = items.filter(
    (item) => matchesActiveFilter(item) || (targetSeq !== null && item.seq === targetSeq),
  );
  const filteredItems = compactLimit ? filteredAll.slice(0, compactLimit) : filteredAll;
  const targetIsInList = targetSeq !== null && items.some((i) => i.seq === targetSeq);
  const pinnedTarget =
    targetedItem && targetSeq !== null && targetedItem.seq === targetSeq && !targetIsInList
      ? targetedItem
      : null;

  const toggleOverCollapse = (overKey: string) => {
    setCollapsedOvers((prev) => {
      const next = new Set(prev);
      if (next.has(overKey)) next.delete(overKey);
      else next.add(overKey);
      return next;
    });
  };

  return (
    <article aria-labelledby="commentary-heading" className="kb-card kb-card-pad flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id="commentary-heading"
            className="text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
          >
            Ball by ball
          </h2>
          {!compactLimit && (
            <span className="rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-text-secondary)]">
              Live commentary
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!compactLimit && (
            <div
              role="group"
              aria-label="Filter commentary"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-full bg-[var(--kb-surface-elevated)] p-0.5"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'wickets', label: 'Wickets' },
                  { id: 'boundaries', label: '4s / 6s' },
                  { id: 'sixes', label: 'Sixes' },
                  { id: 'ai', label: 'AI' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={filter === opt.id}
                  onClick={() => setFilter(opt.id)}
                  className={`kb-press rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    filter === opt.id
                      ? 'bg-[var(--kb-surface)] text-[var(--kb-text)] shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                      : 'text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadLatest()}
            aria-label="Refresh commentary"
            title="Refresh commentary"
            className="kb-press inline-flex size-8 items-center justify-center rounded-full bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)] dark:hover:text-[var(--kb-lime)]"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
          </button>
          {headerAction}
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-xs font-semibold text-[var(--kb-danger)]">
          {error}
        </p>
      )}

      {!compactLimit && targetSeq !== null && targetLookupState === 'loading' && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2 rounded-xl bg-[var(--kb-surface-elevated)] px-3.5 py-2.5 text-xs font-semibold text-[var(--kb-text-muted)]"
        >
          Locating delivery <span className="kb-num font-mono">#{targetSeq}</span> in current match
          cycle…
        </div>
      )}

      {!compactLimit && targetSeq !== null && targetLookupState === 'unavailable' && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--kb-warning)]/30 bg-[var(--kb-warning-soft)] px-3.5 py-2.5 text-xs text-[var(--kb-warning)]"
        >
          <span className="font-semibold">
            Delivery <span className="kb-num font-mono">#{targetSeq}</span> is unavailable in the
            current match cycle (it may belong to an earlier cycle or is not in active commentary
            history).
          </span>
          {onClearTargetSeq && (
            <button
              type="button"
              onClick={onClearTargetSeq}
              className="rounded-md px-2 py-0.5 font-bold underline hover:opacity-80"
            >
              Back to latest
            </button>
          )}
        </div>
      )}

      {!compactLimit && pinnedTarget && (
        <div
          id={`delivery-seq-${pinnedTarget.seq}`}
          data-delivery-seq={pinnedTarget.seq}
          className="mt-2 scroll-mt-24 rounded-2xl border border-[var(--kb-accent)] bg-[var(--kb-accent-soft)]/45 p-3 ring-2 ring-[var(--kb-accent)]/40"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
            <span className="kb-num font-bold tracking-wide text-[var(--kb-accent-text)] uppercase">
              Selected delivery #{pinnedTarget.seq}
            </span>
            {onClearTargetSeq && (
              <button
                type="button"
                onClick={onClearTargetSeq}
                className="font-bold text-[var(--kb-text-muted)] hover:text-[var(--kb-text)] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          {(() => {
            const outcome = getOutcomeBadge(pinnedTarget);
            const isExpanded = expandedSeq === pinnedTarget.seq;
            return (
              <>
                <button
                  ref={targetRowBtnRef}
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedSeq((curr) => (curr === pinnedTarget.seq ? null : pinnedTarget.seq))
                  }
                  className="grid w-full cursor-pointer grid-cols-[44px_34px_1fr] items-center gap-2.5 rounded-xl px-1.5 py-1 text-left hover:bg-[var(--kb-surface)]/50"
                >
                  <b className="kb-num text-[13px] font-bold text-[var(--kb-text)]">
                    {pinnedTarget.overNumber}.{pinnedTarget.legalBallCount}
                  </b>
                  <span
                    className={`kb-num inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center text-[13px] ${outcome.className}`}
                  >
                    {outcome.text}
                  </span>
                  <div className="min-w-0">
                    <p className="leading-[1.4] text-[var(--kb-text)]">
                      {formatDisplayCommentary(pinnedTarget)}
                    </p>
                    <small className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[var(--kb-text-muted)]">
                      <Bot className="h-3 w-3" aria-hidden="true" />
                      <span
                        className={
                          pinnedTarget.source === 'ai'
                            ? 'font-bold text-[var(--kb-blue)]'
                            : 'text-[var(--kb-text-muted)]'
                        }
                      >
                        {pinnedTarget.source === 'ai' ? 'AI' : 'Fallback'}
                      </span>
                      <span>· I{pinnedTarget.inningsNumber}</span>
                    </small>
                  </div>
                </button>
                {isExpanded && (
                  <dl className="kb-animate-popover mt-2 ml-[88px] grid grid-cols-2 gap-2 rounded-xl bg-[var(--kb-surface)] p-3 text-[11px] sm:grid-cols-4">
                    <div>
                      <dt className="text-[var(--kb-text-muted)]">Over.Ball</dt>
                      <dd className="kb-num font-bold text-[var(--kb-text)]">
                        {pinnedTarget.overNumber}.{pinnedTarget.legalBallCount}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--kb-text-muted)]">Runs</dt>
                      <dd className="kb-num font-bold text-[var(--kb-text)]">
                        {pinnedTarget.totalRuns}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--kb-text-muted)]">Wicket</dt>
                      <dd className="font-bold text-[var(--kb-text)]">
                        {pinnedTarget.isWicket ? 'Yes' : 'No'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--kb-text-muted)]">Source</dt>
                      <dd className="font-bold text-[var(--kb-text)] uppercase">
                        {pinnedTarget.source}
                      </dd>
                    </div>
                  </dl>
                )}
              </>
            );
          })()}
        </div>
      )}

      <div
        className={`kb-scroll mt-2 flex flex-col divide-y divide-[var(--kb-border)] pr-1 ${
          fullPage ? '' : 'max-h-[420px] overflow-y-auto'
        }`}
        aria-live="polite"
      >
        {loading && items.length === 0 ? (
          <div className="flex flex-col gap-2 py-2">
            {Array.from({ length: compactLimit ?? 4 }).map((_, i) => (
              <div key={i} className="kb-skeleton h-14 rounded-[14px]" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-[var(--kb-text-muted)]">
            {items.length === 0
              ? 'No deliveries recorded yet in this innings.'
              : `No ${filter === 'ai' ? 'AI' : filter} deliveries in the loaded commentary window.`}
          </p>
        ) : (
          filteredItems.map((item, idx) => {
            const key = `${item.cycleId}:${item.seq}`;
            const overKey = `${item.cycleId}:I${item.inningsNumber}:O${item.overNumber}`;
            const prevItem = filteredItems[idx - 1];
            const showOverHeader =
              !compactLimit &&
              (!prevItem ||
                prevItem.overNumber !== item.overNumber ||
                prevItem.inningsNumber !== item.inningsNumber);
            const isOverCollapsed =
              fullPage && collapsedOvers.has(overKey) && item.seq !== targetSeq;
            const isExpanded = expandedSeq === item.seq;
            const isTargeted = targetSeq !== null && item.seq === targetSeq;
            const revealedOutsideFilter = isTargeted && !matchesActiveFilter(item);
            const outcome = getOutcomeBadge(item);
            const shouldAnimate = animatedKeys.has(key);
            return (
              <Fragment key={key}>
                {showOverHeader && (
                  <button
                    type="button"
                    aria-expanded={!isOverCollapsed}
                    onClick={() => toggleOverCollapse(overKey)}
                    className="flex w-full items-center gap-3 py-2 text-[11px] font-bold text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]"
                  >
                    <span className="h-px flex-1 bg-[var(--kb-border)]" aria-hidden="true" />
                    <span>
                      Innings {item.inningsNumber} · Over {item.overNumber + 1}
                      {fullPage && (isOverCollapsed ? ' (Show)' : ' (Hide)')}
                    </span>
                    <span className="h-px flex-1 bg-[var(--kb-border)]" aria-hidden="true" />
                  </button>
                )}
                {!isOverCollapsed && (
                  <div
                    id={isTargeted ? `delivery-seq-${item.seq}` : undefined}
                    data-delivery-seq={item.seq}
                    className={`py-3 text-[14px] ${shouldAnimate ? 'kb-animate-enter' : ''} ${
                      isTargeted
                        ? 'scroll-mt-24 rounded-2xl bg-[var(--kb-accent-soft)]/45 px-2 ring-2 ring-[var(--kb-accent)]/50'
                        : ''
                    }`}
                  >
                    {isTargeted && (
                      <div className="mb-1 flex items-center justify-between gap-2 px-1.5 text-[11px]">
                        <span className="kb-num font-bold tracking-wide text-[var(--kb-accent-text)] uppercase">
                          Delivery #{item.seq}
                          {revealedOutsideFilter ? ' · shown outside active filter' : ''}
                        </span>
                        {onClearTargetSeq && (
                          <button
                            type="button"
                            onClick={onClearTargetSeq}
                            className="font-bold text-[var(--kb-text-muted)] hover:text-[var(--kb-text)] hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                    <button
                      ref={isTargeted ? targetRowBtnRef : undefined}
                      type="button"
                      disabled={!fullPage}
                      aria-expanded={fullPage ? isExpanded : undefined}
                      onClick={() =>
                        fullPage && setExpandedSeq((curr) => (curr === item.seq ? null : item.seq))
                      }
                      className={`grid w-full grid-cols-[44px_34px_1fr] items-center gap-2.5 text-left ${
                        fullPage
                          ? 'cursor-pointer rounded-xl px-1.5 py-1 hover:bg-[var(--kb-surface-elevated)]/60'
                          : 'cursor-default'
                      }`}
                    >
                      <b className="kb-num text-[13px] font-bold text-[var(--kb-text)]">
                        {item.overNumber}.{item.legalBallCount}
                      </b>
                      <span
                        className={`kb-num inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center text-[13px] ${outcome.className}`}
                      >
                        {outcome.text}
                      </span>
                      <div className="min-w-0">
                        <p className="leading-[1.4] text-[var(--kb-text)]">
                          {formatDisplayCommentary(item)}
                        </p>
                        <small className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[var(--kb-text-muted)]">
                          <Bot className="h-3 w-3" aria-hidden="true" />
                          <span
                            className={
                              item.source === 'ai'
                                ? 'font-bold text-[var(--kb-blue)]'
                                : 'text-[var(--kb-text-muted)]'
                            }
                          >
                            {item.source === 'ai' ? 'AI' : 'Fallback'}
                          </span>
                          <span>· I{item.inningsNumber}</span>
                        </small>
                      </div>
                    </button>
                    {fullPage && isExpanded && (
                      <dl className="kb-animate-popover mt-2 ml-[88px] grid grid-cols-2 gap-2 rounded-xl bg-[var(--kb-surface-elevated)] p-3 text-[11px] sm:grid-cols-4">
                        <div>
                          <dt className="text-[var(--kb-text-muted)]">Over.Ball</dt>
                          <dd className="kb-num font-bold text-[var(--kb-text)]">
                            {item.overNumber}.{item.legalBallCount}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--kb-text-muted)]">Runs</dt>
                          <dd className="kb-num font-bold text-[var(--kb-text)]">
                            {item.totalRuns}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--kb-text-muted)]">Wicket</dt>
                          <dd className="font-bold text-[var(--kb-text)]">
                            {item.isWicket ? 'Yes' : 'No'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--kb-text-muted)]">Source</dt>
                          <dd className="font-bold uppercase text-[var(--kb-text)]">
                            {item.source}
                          </dd>
                        </div>
                      </dl>
                    )}
                  </div>
                )}
              </Fragment>
            );
          })
        )}

        {!compactLimit && nextBeforeSeq && (
          <div className="pt-3 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              className="kb-press min-h-[40px] rounded-full bg-[var(--kb-surface-elevated)] px-5 py-2 text-[12px] font-bold text-[var(--kb-text)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)]"
            >
              {loadingMore ? 'Loading…' : 'Load earlier commentary'}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
