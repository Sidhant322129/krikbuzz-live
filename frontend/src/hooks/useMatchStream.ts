import { useEffect, useRef, useState } from 'react';
import {
  ballWsMessageSchema,
  chatWsMessageSchema,
  commentaryReadyWsMessageSchema,
  inningsSummaryReadyWsMessageSchema,
  type BallWsMessage,
  type ChatWsMessage,
  type CommentaryReadyWsMessage,
  type InningsSummaryReadyWsMessage,
  type LeaderboardUpdatedWsMessage,
  type OverSettledWsMessage,
  type PredictionLockedWsMessage,
  type WsConnectionState,
} from '@krikbuzz/shared';

export interface ReconnectEpisode {
  id: string;
  fromSeq: number;
  toSeq: number;
}

export interface MatchStreamSnapshot {
  status: WsConnectionState;
  lastSeq: number;
  reconnectCount: number;
  recoveredCount: number;
  lastSyncAt: string | null;
  lastAiProvenance: 'ai' | 'fallback' | null;
  reconnectEpisode: ReconnectEpisode | null;
  balls: BallWsMessage[];
  latestBall: BallWsMessage | null;
  lastPredictionLocked: PredictionLockedWsMessage | null;
  lastOverSettled: OverSettledWsMessage | null;
  lastLeaderboardUpdate: LeaderboardUpdatedWsMessage | null;
  lastChatMessage: ChatWsMessage | null;
  lastCommentaryReady: CommentaryReadyWsMessage | null;
  lastSummaryReady: InningsSummaryReadyWsMessage | null;
  error: string | null;
}

const MAX_RECENT_BALLS = 24;
const GAP_RETRY_DELAY_MS = 300;

function buildWsUrl(matchId: string, since: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

function normalizeRestBall(
  raw: unknown,
  matchId: string,
  fallback: BallWsMessage | null,
): BallWsMessage | null {
  const item = raw as Record<string, unknown>;
  const candidate = {
    type: 'ball',
    matchId: item.matchId ?? matchId,
    seq: item.seq,
    cycleId: item.matchCycleId ?? fallback?.cycleId ?? 'cycle-unknown',
    inningsNumber: item.inningsNumber ?? fallback?.inningsNumber ?? 1,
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
  return parsed.success ? parsed.data : null;
}

/**
 * Resilient match WebSocket hook with strictly contiguous sequence recovery.
 * - Never advances lastSeq past a missing sequence number.
 * - Buffers live deliveries arriving during gap recovery.
 * - Retries incomplete or failed backfills until contiguous order is restored.
 */
export function useMatchStream(matchId: string, initialSince: number | null): MatchStreamSnapshot {
  const [status, setStatus] = useState<WsConnectionState>('CONNECTING');
  const [lastSeq, setLastSeq] = useState<number>(initialSince ?? 0);
  const [reconnectCount, setReconnectCount] = useState<number>(0);
  const [recoveredCount, setRecoveredCount] = useState<number>(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastAiProvenance, setLastAiProvenance] = useState<'ai' | 'fallback' | null>(null);
  const [reconnectEpisode, setReconnectEpisode] = useState<ReconnectEpisode | null>(null);
  const [balls, setBalls] = useState<BallWsMessage[]>([]);
  const [lastPredictionLocked, setLastPredictionLocked] =
    useState<PredictionLockedWsMessage | null>(null);
  const [lastOverSettled, setLastOverSettled] = useState<OverSettledWsMessage | null>(null);
  const [lastLeaderboardUpdate, setLastLeaderboardUpdate] =
    useState<LeaderboardUpdatedWsMessage | null>(null);
  const [lastChatMessage, setLastChatMessage] = useState<ChatWsMessage | null>(null);
  const [lastCommentaryReady, setLastCommentaryReady] = useState<CommentaryReadyWsMessage | null>(
    null,
  );
  const [lastSummaryReady, setLastSummaryReady] = useState<InningsSummaryReadyWsMessage | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(initialSince ?? 0);
  const attemptRef = useRef<number>(0);
  const socketGenRef = useRef<number>(0);
  const gapRecoveryInFlightRef = useRef<boolean>(false);
  const pendingBufferRef = useRef<Map<number, BallWsMessage>>(new Map());
  const hasOpenedOnceRef = useRef<boolean>(false);
  const outageFromSeqRef = useRef<number | null>(null);
  const lastEpisodeKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialSince === null) {
      setStatus('CONNECTING');
      return;
    }

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let gapRetryTimer: number | null = null;
    let replaySettleTimer: number | null = null;

    lastSeqRef.current = initialSince;
    pendingBufferRef.current.clear();
    gapRecoveryInFlightRef.current = false;
    hasOpenedOnceRef.current = false;
    outageFromSeqRef.current = null;
    lastEpisodeKeyRef.current = null;
    setLastSeq(initialSince);
    setRecoveredCount(0);
    setLastSyncAt(null);
    setReconnectEpisode(null);
    setBalls([]);
    setError(null);
    setStatus(navigator.onLine ? 'CONNECTING' : 'OFFLINE');

    const finalizeOutageIfCaughtUp = () => {
      if (outageFromSeqRef.current === null) return;
      if (pendingBufferRef.current.size > 0) return;
      const fromSeq = outageFromSeqRef.current;
      const toSeq = lastSeqRef.current;
      outageFromSeqRef.current = null;
      if (toSeq <= fromSeq) return;
      const id = `${fromSeq}-${toSeq}`;
      if (lastEpisodeKeyRef.current === id) return;
      lastEpisodeKeyRef.current = id;
      setReconnectEpisode({ id, fromSeq, toSeq });
    };

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const clearGapRetryTimer = () => {
      if (gapRetryTimer !== null) {
        window.clearTimeout(gapRetryTimer);
        gapRetryTimer = null;
      }
    };

    const clearReplaySettleTimer = () => {
      if (replaySettleTimer !== null) {
        window.clearTimeout(replaySettleTimer);
        replaySettleTimer = null;
      }
    };

    const scheduleReplaySettle = () => {
      clearReplaySettleTimer();
      replaySettleTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (pendingBufferRef.current.size === 0) {
          setStatus('LIVE');
          finalizeOutageIfCaughtUp();
        }
      }, 350);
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

    /**
     * Drains strictly contiguous balls (lastSeq + 1, lastSeq + 2, ...) from pendingBufferRef.
     * Stops immediately at the first missing sequence number.
     */
    const drainContiguousBuffer = (): BallWsMessage[] => {
      const drained: BallWsMessage[] = [];
      while (pendingBufferRef.current.has(lastSeqRef.current + 1)) {
        const nextSeq = lastSeqRef.current + 1;
        const ball = pendingBufferRef.current.get(nextSeq)!;
        pendingBufferRef.current.delete(nextSeq);
        lastSeqRef.current = nextSeq;
        drained.push(ball);
      }
      // Drop any stale buffered frames <= current cursor.
      for (const seq of pendingBufferRef.current.keys()) {
        if (seq <= lastSeqRef.current) {
          pendingBufferRef.current.delete(seq);
        }
      }
      return drained;
    };

    const recoverGap = async () => {
      if (gapRecoveryInFlightRef.current || cancelled) return;
      if (pendingBufferRef.current.size === 0) return;

      gapRecoveryInFlightRef.current = true;
      clearGapRetryTimer();
      setStatus('CATCHING_UP');

      const fallback = pendingBufferRef.current.values().next().value ?? null;
      let shouldRetry = false;

      try {
        const res = await fetch(
          `/api/matches/${encodeURIComponent(matchId)}/balls?since=${lastSeqRef.current}`,
          { headers: { Accept: 'application/json' }, cache: 'no-store' },
        );
        if (!res.ok) throw new Error(`Gap recovery HTTP ${res.status}`);
        const data = (await res.json()) as { balls?: unknown[] };
        if (cancelled) return;

        for (const raw of data.balls ?? []) {
          const normalized = normalizeRestBall(raw, matchId, fallback);
          if (normalized && normalized.seq > lastSeqRef.current) {
            pendingBufferRef.current.set(normalized.seq, normalized);
          }
        }

        const drained = drainContiguousBuffer();
        if (drained.length > 0) {
          setLastSeq(lastSeqRef.current);
          setRecoveredCount((c) => c + drained.length);
          setLastSyncAt(new Date().toISOString());
          mergeSortedBalls(drained);
        }

        if (pendingBufferRef.current.size > 0) {
          // Still missing at least one intermediate sequence; NEVER skip ahead.
          setStatus('CATCHING_UP');
          shouldRetry = true;
        } else {
          setStatus('LIVE');
          finalizeOutageIfCaughtUp();
        }
      } catch {
        if (!cancelled) {
          setStatus('CATCHING_UP');
          shouldRetry = true;
        }
      } finally {
        gapRecoveryInFlightRef.current = false;
        if (shouldRetry && !cancelled) {
          gapRetryTimer = window.setTimeout(() => {
            void recoverGap();
          }, GAP_RETRY_DELAY_MS);
        }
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
        const wasReconnect =
          hasOpenedOnceRef.current && (attemptRef.current > 0 || outageFromSeqRef.current !== null);
        hasOpenedOnceRef.current = true;
        attemptRef.current = 0;
        if (wasReconnect) {
          setReconnectCount((c) => c + 1);
        }
        setError(null);
        setStatus(pendingBufferRef.current.size > 0 ? 'CATCHING_UP' : 'LIVE');
        // Note: wait briefly for any replayed balls on reconnect before closing zero-ball outages
        // when balls arrive sequentially via WS replay.
      });

      socket.addEventListener('message', (event) => {
        if (!isActive()) return;
        try {
          const raw: unknown = JSON.parse(String(event.data));
          if (raw && typeof raw === 'object' && 'type' in raw) {
            const msgType = (raw as { type?: string; matchId?: string }).type;
            const msgMatchId = (raw as { matchId?: string }).matchId;
            if (msgMatchId === matchId) {
              if (msgType === 'prediction_locked') {
                setLastPredictionLocked(raw as PredictionLockedWsMessage);
                return;
              }
              if (msgType === 'over_settled') {
                setLastOverSettled(raw as OverSettledWsMessage);
                return;
              }
              if (msgType === 'leaderboard_updated') {
                setLastLeaderboardUpdate(raw as LeaderboardUpdatedWsMessage);
                return;
              }
              if (msgType === 'chat_message') {
                const parsedChat = chatWsMessageSchema.safeParse(raw);
                if (parsedChat.success) {
                  setLastChatMessage(parsedChat.data);
                }
                return;
              }
              if (msgType === 'commentary_ready') {
                const parsedComm = commentaryReadyWsMessageSchema.safeParse(raw);
                if (parsedComm.success) {
                  setLastCommentaryReady(parsedComm.data);
                  setLastAiProvenance(parsedComm.data.source);
                  setLastSyncAt(new Date().toISOString());
                }
                return;
              }
              if (msgType === 'innings_summary_ready') {
                const parsedSummary = inningsSummaryReadyWsMessageSchema.safeParse(raw);
                if (parsedSummary.success) {
                  setLastSummaryReady(parsedSummary.data);
                }
                return;
              }
            }
          }

          const parsed = ballWsMessageSchema.safeParse(raw);
          if (!parsed.success) return;
          const ball = parsed.data;
          if (ball.matchId !== matchId) return;
          if (ball.seq <= lastSeqRef.current) return;

          if (
            gapRecoveryInFlightRef.current ||
            (lastSeqRef.current > 0 && ball.seq > lastSeqRef.current + 1)
          ) {
            // Buffer and recover missing contiguous sequence before advancing cursor.
            pendingBufferRef.current.set(ball.seq, ball);
            void recoverGap();
            return;
          }

          lastSeqRef.current = ball.seq;
          const extraDrained = drainContiguousBuffer();
          setLastSeq(lastSeqRef.current);
          setLastSyncAt(new Date().toISOString());
          if (ball.replayed || extraDrained.length > 0) {
            setRecoveredCount((c) => c + (ball.replayed ? 1 : 0) + extraDrained.length);
          }
          const isCatchingUp = pendingBufferRef.current.size > 0 || Boolean(ball.replayed);
          setStatus(isCatchingUp ? 'CATCHING_UP' : 'LIVE');
          mergeSortedBalls([ball, ...extraDrained]);
          // When replay completes and we return to LIVE, finalize the reconnect catch-up range.
          if (!isCatchingUp) {
            clearReplaySettleTimer();
            finalizeOutageIfCaughtUp();
          } else if (pendingBufferRef.current.size === 0) {
            // Also settle automatically after replay burst ends even if no new live ball arrives yet.
            scheduleReplaySettle();
          }
        } catch {
          // Ignore malformed non-JSON frames.
        }
      });

      socket.addEventListener('close', () => {
        if (!isActive()) return;
        if (hasOpenedOnceRef.current && outageFromSeqRef.current === null) {
          outageFromSeqRef.current = lastSeqRef.current;
        }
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
        if (hasOpenedOnceRef.current && outageFromSeqRef.current === null) {
          outageFromSeqRef.current = lastSeqRef.current;
        }
        clearReconnectTimer();
        clearGapRetryTimer();
        clearReplaySettleTimer();
        if (ws) {
          socketGenRef.current += 1;
          const oldWs = ws;
          ws = null;
          try {
            oldWs.close(1000, 'Browser offline');
          } catch {
            // ignore
          }
        }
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
      clearGapRetryTimer();
      clearReplaySettleTimer();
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
    reconnectCount,
    recoveredCount,
    lastSyncAt,
    lastAiProvenance,
    reconnectEpisode,
    balls,
    latestBall: balls[0] ?? null,
    lastPredictionLocked,
    lastOverSettled,
    lastLeaderboardUpdate,
    lastChatMessage,
    lastCommentaryReady,
    lastSummaryReady,
    error,
  };
}
