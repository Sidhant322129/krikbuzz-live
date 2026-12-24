import { useCallback, useEffect, useRef, useState } from 'react';
import type { BallWsMessage } from '@krikbuzz/shared';

export type CricketEventKind =
  'four' | 'six' | 'wicket' | 'free_hit' | 'over_complete' | 'fifty' | 'century' | 'innings_end';

export interface ActiveCricketEvent {
  id: string;
  kind: CricketEventKind;
  headline: string;
  subline: string;
  seq: number;
}

interface UseCricketEventControllerOptions {
  matchId: string;
  latestBall: BallWsMessage | null;
  enabled: boolean;
  /** Initial snapshot seq so historical balls never trigger celebrations. */
  baselineSeq: number | null;
}

const EVENT_DURATION_MS: Record<CricketEventKind, number> = {
  four: 2600,
  six: 3000,
  wicket: 3400,
  free_hit: 2400,
  over_complete: 2200,
  fifty: 3400,
  century: 3800,
  innings_end: 3600,
};

/**
 * Centralized cricket event animation controller.
 * - Deduplicates by `${matchId}:${cycleId}:${seq}` (and custom trigger keys)
 * - Strictly ignores historical/replayed deliveries and initial snapshot
 * - Cancels stale celebration timers so animations never stack or lag live scoring
 */
export function useCricketEventController({
  matchId,
  latestBall,
  enabled,
  baselineSeq,
}: UseCricketEventControllerOptions): {
  activeEvent: ActiveCricketEvent | null;
  triggerCustomEvent: (event: Omit<ActiveCricketEvent, 'id'> & { dedupeKey: string }) => void;
  dismissEvent: () => void;
} {
  const [activeEvent, setActiveEvent] = useState<ActiveCricketEvent | null>(null);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);
  const prevBallRef = useRef<{ cycleId: string; inningsNumber: number; overNumber: number } | null>(
    null,
  );

  const enqueueEvent = useCallback((dedupeKey: string, next: Omit<ActiveCricketEvent, 'id'>) => {
    if (seenKeysRef.current.has(dedupeKey)) return;
    seenKeysRef.current.add(dedupeKey);

    // Keep bounded memory footprint
    if (seenKeysRef.current.size > 240) {
      const oldest = seenKeysRef.current.values().next().value;
      if (oldest) seenKeysRef.current.delete(oldest);
    }

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const fullEvent: ActiveCricketEvent = { ...next, id: dedupeKey };
    setActiveEvent(fullEvent);
    timerRef.current = window.setTimeout(() => {
      setActiveEvent((curr) => (curr?.id === fullEvent.id ? null : curr));
      timerRef.current = null;
    }, EVENT_DURATION_MS[fullEvent.kind]);
  }, []);

  const triggerCustomEvent = useCallback(
    (event: Omit<ActiveCricketEvent, 'id'> & { dedupeKey: string }) => {
      if (!enabled) return;
      const { dedupeKey, ...rest } = event;
      enqueueEvent(dedupeKey, rest);
    },
    [enabled, enqueueEvent],
  );

  useEffect(() => {
    if (!enabled) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setActiveEvent(null);
      return;
    }

    if (!latestBall || latestBall.matchId !== matchId) return;
    if (latestBall.replayed) return;
    if (baselineSeq !== null && latestBall.seq <= baselineSeq) {
      prevBallRef.current = {
        cycleId: latestBall.cycleId,
        inningsNumber: latestBall.inningsNumber,
        overNumber: latestBall.overNumber,
      };
      return;
    }

    const dedupeKey = `${matchId}:${latestBall.cycleId}:${latestBall.seq}`;
    const prev = prevBallRef.current;
    prevBallRef.current = {
      cycleId: latestBall.cycleId,
      inningsNumber: latestBall.inningsNumber,
      overNumber: latestBall.overNumber,
    };

    if (seenKeysRef.current.has(dedupeKey)) return;

    const overLabel = `${latestBall.overNumber}.${latestBall.legalBallCount}`;
    let next: Omit<ActiveCricketEvent, 'id'> | null = null;

    if (
      prev &&
      prev.cycleId === latestBall.cycleId &&
      latestBall.inningsNumber > prev.inningsNumber
    ) {
      next = {
        kind: 'innings_end',
        headline: 'INNINGS BREAK',
        subline: `Innings ${latestBall.inningsNumber} underway`,
        seq: latestBall.seq,
      };
    } else if (latestBall.isWicket) {
      const wType = latestBall.wicketType
        ? latestBall.wicketType.replace(/_/g, ' ').toUpperCase()
        : 'OUT';
      next = {
        kind: 'wicket',
        headline: 'WICKET',
        subline: `${wType} · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.boundaryType === 'six' || latestBall.batterRuns === 6) {
      next = {
        kind: 'six',
        headline: 'MAXIMUM SIX',
        subline: `+6 runs · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.boundaryType === 'four' || latestBall.batterRuns === 4) {
      next = {
        kind: 'four',
        headline: 'FOUR',
        subline: `Boundary · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.freeHitDelivery) {
      next = {
        kind: 'free_hit',
        headline: 'FREE HIT',
        subline: `No-ball bonus delivery · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.isLegalDelivery && latestBall.legalBallCount === 6) {
      next = {
        kind: 'over_complete',
        headline: `OVER ${latestBall.overNumber + 1} COMPLETE`,
        subline: latestBall.score
          ? `${latestBall.score.totalRuns}/${latestBall.score.wickets} · RR ${latestBall.score.runRate.toFixed(2)}`
          : 'End of over',
        seq: latestBall.seq,
      };
    }

    if (!next) {
      seenKeysRef.current.add(dedupeKey);
      return;
    }

    enqueueEvent(dedupeKey, next);
  }, [matchId, latestBall, enabled, baselineSeq, enqueueEvent]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const dismissEvent = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setActiveEvent(null);
  }, []);

  return {
    activeEvent,
    triggerCustomEvent,
    dismissEvent,
  };
}
