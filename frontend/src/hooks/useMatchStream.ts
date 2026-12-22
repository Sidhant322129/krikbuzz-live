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

export function useMatchStream(matchId: string, initialSince: number = 0): MatchStreamSnapshot {
  const [status, setStatus] = useState<WsConnectionState>('CONNECTING');
  const [lastSeq, setLastSeq] = useState<number>(initialSince);
  const [balls, setBalls] = useState<BallWsMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(initialSince);
  const attemptRef = useRef<number>(0);

  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    lastSeqRef.current = initialSince;
    setLastSeq(initialSince);
    setBalls([]);
    setError(null);
    setStatus(navigator.onLine ? 'CONNECTING' : 'OFFLINE');

    const scheduleReconnect = () => {
      if (cancelled) return;
      attemptRef.current += 1;
      const base = Math.min(15_000, 1000 * 2 ** Math.min(attemptRef.current, 4));
      const jitter = Math.floor(Math.random() * 400);
      setStatus(navigator.onLine ? 'RECONNECTING' : 'OFFLINE');
      reconnectTimer = window.setTimeout(connect, base + jitter);
    };

    const connect = () => {
      if (cancelled) return;
      if (!navigator.onLine) {
        setStatus('OFFLINE');
        return;
      }

      setStatus(attemptRef.current > 0 ? 'RECONNECTING' : 'CONNECTING');
      const url = buildWsUrl(matchId, lastSeqRef.current);
      ws = new WebSocket(url);

      ws.addEventListener('open', () => {
        if (cancelled) return;
        attemptRef.current = 0;
        setError(null);
        setStatus('LIVE');
      });

      ws.addEventListener('message', (event) => {
        if (cancelled) return;
        try {
          const raw: unknown = JSON.parse(String(event.data));
          const parsed = ballWsMessageSchema.safeParse(raw);
          if (!parsed.success) return;
          const ball = parsed.data;
          if (ball.matchId !== matchId) return;
          if (ball.seq <= lastSeqRef.current) return; // deduplicate

          lastSeqRef.current = ball.seq;
          setLastSeq(ball.seq);
          setStatus(ball.replayed ? 'CATCHING_UP' : 'LIVE');
          setBalls((prev) => [ball, ...prev].slice(0, MAX_RECENT_BALLS));
        } catch {
          // Ignore malformed non-JSON frames.
        }
      });

      ws.addEventListener('close', () => {
        if (cancelled) return;
        scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        if (cancelled) return;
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
      if (!cancelled) setStatus('OFFLINE');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.close(1000, 'Component unmounted');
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
