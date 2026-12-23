import { useEffect, useRef, useState } from 'react';
import type { BallWsMessage } from '@krikbuzz/shared';

export type CricketEventKind =
  'four' | 'six' | 'wicket' | 'free_hit' | 'fifty' | 'century' | 'innings_end';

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
  fifty: 3200,
  century: 3600,
  innings_end: 3600,
};

/**
 * Centralized cricket event animation controller.
 * - Deduplicates by `${matchId}:${cycleId}:${seq}`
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
  dismissEvent: () => void;
} {
  const [activeEvent, setActiveEvent] = useState<ActiveCricketEvent | null>(null);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);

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
    if (baselineSeq !== null && latestBall.seq <= baselineSeq) return;

    const dedupeKey = `${matchId}:${latestBall.cycleId}:${latestBall.seq}`;
    if (seenKeysRef.current.has(dedupeKey)) return;
    seenKeysRef.current.add(dedupeKey);

    // Keep bounded memory footprint
    if (seenKeysRef.current.size > 200) {
      const oldest = seenKeysRef.current.values().next().value;
      if (oldest) seenKeysRef.current.delete(oldest);
    }

    const overLabel = `${latestBall.overNumber}.${latestBall.legalBallCount}`;
    let next: ActiveCricketEvent | null = null;

    if (latestBall.isWicket) {
      const wType = latestBall.wicketType
        ? latestBall.wicketType.replace(/_/g, ' ').toUpperCase()
        : 'OUT';
      next = {
        id: dedupeKey,
        kind: 'wicket',
        headline: 'WICKET',
        subline: `${wType} · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.boundaryType === 'six' || latestBall.batterRuns === 6) {
      next = {
        id: dedupeKey,
        kind: 'six',
        headline: 'MAXIMUM SIX',
        subline: `+6 runs · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.boundaryType === 'four' || latestBall.batterRuns === 4) {
      next = {
        id: dedupeKey,
        kind: 'four',
        headline: 'FOUR',
        subline: `Boundary · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    } else if (latestBall.freeHitDelivery) {
      next = {
        id: dedupeKey,
        kind: 'free_hit',
        headline: 'FREE HIT',
        subline: `No-ball bonus delivery · Over ${overLabel}`,
        seq: latestBall.seq,
      };
    }

    if (!next) return;

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    setActiveEvent(next);
    timerRef.current = window.setTimeout(() => {
      setActiveEvent((curr) => (curr?.id === next.id ? null : curr));
      timerRef.current = null;
    }, EVENT_DURATION_MS[next.kind]);
  }, [matchId, latestBall, enabled, baselineSeq]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return {
    activeEvent,
    dismissEvent: () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setActiveEvent(null);
    },
  };
}
