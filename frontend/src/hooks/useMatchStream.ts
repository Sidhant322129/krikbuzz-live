import { useEffect, useRef, useState } from 'react';
import { ballWsMessageSchema, type BallWsMessage, type WsConnectionState } from '@krikbuzz/shared';

export interface MatchStreamSnapshot {
  status: WsConnectionState;
  lastSeq: number;
  balls: BallWsMessage[];
  latestBall: BallWsMessage | null;
  error: string | null;
}

const MAX_RECENT_BALLS = 24;

function buildWsUrl(matchId: string, since: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

/**
 * Resilient match WebSocket hook.
 * - Waits until initialSince is non-null (prevents unnecessary initial since=0 connection).
 * - Tracks contiguous sequence cursor; detects forward gaps and recovers via REST replay.
 * - Guards against stale socket callbacks and guarantees at most one active socket + timer.
 */
export function useMatchStream(matchId: string, initialSince: number | null): MatchStreamSnapshot {
  const [status, setStatus] = useState<WsConnectionState>('CONNECTING');
  const [lastSeq, setLastSeq] = useState<number>(initialSince ?? 0);
  const [balls, setBalls] = useState<BallWsMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(initialSince ?? 0);
  const attemptRef = useRef<number>(0);
  const socketGenRef = useRef<number>(0);
  const gapRecoveryInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    if (initialSince === null) {
      setStatus('CONNECTING');
      return;
    }

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    lastSeqRef.current = initialSince;
    setLastSeq(initialSince);
    setBalls([]);
    setError(null);
    setStatus(navigator.onLine ? 'CONNECTING' : 'OFFLINE');

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const mergeSortedBalls = (incoming: BallWsMessage[]) => {
      if (incoming.length === 0) return;
      setBalls((prev) => {
        const bySeq = new Map<number, BallWsMessage>();
        for (const b of prev) bySeq.set(b.seq, b);
        for (const b of incoming) bySeq.set(b.seq, b);
        return [...bySeq.values()].sort((a, b) => b.seq - a.seq).slice(0, MAX_RECENT_BALLS);
      });
    };

    const recoverGap = async (pendingBall: BallWsMessage) => {
      if (gapRecoveryInFlightRef.current || cancelled) return;
      gapRecoveryInFlightRef.current = true;
      setStatus('CATCHING_UP');

      try {
        const res = await fetch(
          `/api/matches/${encodeURIComponent(matchId)}/balls?since=${lastSeqRef.current}`,
          { headers: { Accept: 'application/json' }, cache: 'no-store' },
        );
        if (!res.ok) throw new Error(`Gap recovery HTTP ${res.status}`);
        const data = (await res.json()) as { balls?: unknown[] };
        if (cancelled) return;

        const recovered: BallWsMessage[] = [];
        for (const raw of data.balls ?? []) {
          const item = raw as Record<string, unknown>;
          const candidate = {
            type: 'ball',
            matchId: item.matchId ?? matchId,
            seq: item.seq,
            cycleId: item.matchCycleId ?? pendingBall.cycleId,
            inningsNumber: item.inningsNumber ?? pendingBall.inningsNumber,
            overNumber: item.overNumber ?? 0,
            deliveryIndex: item.deliveryIndex ?? 1,
            legalBallCount: item.legalBallCount ?? 0,
            strikerId: item.strikerId ?? '',
            nonStrikerId: item.nonStrikerId ?? '',
            bowlerId: item.bowlerId ?? '',
            batterRuns: item.batterRuns ?? 0,
            extraRuns: item.extraRuns ?? 0,
            extraType: item.extraType ?? 'none',
            secondaryExtraType: item.secondaryExtraType ?? 'none',
            secondaryExtraRuns: item.secondaryExtraRuns ?? 0,
            totalRuns: item.totalRuns ?? 0,
            isLegalDelivery: Boolean(item.isLegalDelivery),
            isWicket: Boolean(item.isWicket),
            wicketType: item.wicketType ?? null,
            dismissedPlayerId: item.dismissedPlayerId ?? null,
            boundaryType: item.boundaryType ?? 'none',
            freeHitDelivery: Boolean(item.freeHitDelivery),
            bowledAt: item.bowledAt ?? new Date().toISOString(),
            replayed: true,
          };
          const parsed = ballWsMessageSchema.safeParse(candidate);
          if (parsed.success && parsed.data.seq > lastSeqRef.current) {
            recovered.push(parsed.data);
          }
        }

        const combined = [...recovered, pendingBall].sort((a, b) => a.seq - b.seq);
        const applied: BallWsMessage[] = [];
        for (const b of combined) {
          if (b.seq <= lastSeqRef.current) continue;
          lastSeqRef.current = b.seq;
          applied.push(b);
        }
        if (applied.length > 0) {
          setLastSeq(lastSeqRef.current);
          mergeSortedBalls(applied);
        }
        setStatus('LIVE');
      } catch {
        if (!cancelled) {
          setStatus('RECONNECTING');
        }
      } finally {
        gapRecoveryInFlightRef.current = false;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      clearReconnectTimer();
      attemptRef.current += 1;
      const base = Math.min(15_000, 1000 * 2 ** Math.min(attemptRef.current, 4));
      const jitter = Math.floor(Math.random() * 400);
      setStatus(navigator.onLine ? 'RECONNECTING' : 'OFFLINE');
      reconnectTimer = window.setTimeout(connect, base + jitter);
    };

    const connect = () => {
      if (cancelled) return;
      clearReconnectTimer();
      if (!navigator.onLine) {
        setStatus('OFFLINE');
        return;
      }

      if (ws) {
        try {
          ws.close(1000, 'Replaced by newer connection');
        } catch {
          // ignore
        }
      }

      const myGen = ++socketGenRef.current;
      setStatus(attemptRef.current > 0 ? 'RECONNECTING' : 'CONNECTING');
      const socket = new WebSocket(buildWsUrl(matchId, lastSeqRef.current));
      ws = socket;

      const isActive = () => !cancelled && socketGenRef.current === myGen;

      socket.addEventListener('open', () => {
        if (!isActive()) return;
        attemptRef.current = 0;
        setError(null);
        setStatus('LIVE');
      });

      socket.addEventListener('message', (event) => {
        if (!isActive()) return;
        try {
          const raw: unknown = JSON.parse(String(event.data));
          const parsed = ballWsMessageSchema.safeParse(raw);
          if (!parsed.success) return;
          const ball = parsed.data;
          if (ball.matchId !== matchId) return;
          if (ball.seq <= lastSeqRef.current) return; // Ignore duplicates/out-of-order

          // Detect forward sequence gap and backfill before advancing cursor
          if (lastSeqRef.current > 0 && ball.seq > lastSeqRef.current + 1) {
            void recoverGap(ball);
            return;
          }

          lastSeqRef.current = ball.seq;
          setLastSeq(ball.seq);
          setStatus(ball.replayed ? 'CATCHING_UP' : 'LIVE');
          mergeSortedBalls([ball]);
        } catch {
          // Ignore malformed non-JSON frames.
        }
      });

      socket.addEventListener('close', () => {
        if (!isActive()) return;
        scheduleReconnect();
      });

      socket.addEventListener('error', () => {
        if (!isActive()) return;
        setError('Realtime stream interrupted.');
      });
    };

    const handleOnline = () => {
      if (!cancelled) {
        attemptRef.current = 0;
        connect();
      }
    };
    const handleOffline = () => {
      if (!cancelled) {
        clearReconnectTimer();
        setStatus('OFFLINE');
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      cancelled = true;
      socketGenRef.current += 1;
      clearReconnectTimer();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (ws) {
        try {
          ws.close(1000, 'Component unmounted');
        } catch {
          // ignore
        }
      }
    };
  }, [matchId, initialSince]);

  return {
    status,
    lastSeq,
    balls,
    latestBall: balls[0] ?? null,
    error,
  };
}
