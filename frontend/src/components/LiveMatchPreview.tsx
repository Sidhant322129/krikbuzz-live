import { useEffect, useState } from 'react';
import { Radio, WifiOff } from 'lucide-react';
import type { BallWsMessage, WsConnectionState } from '@krikbuzz/shared';
import { useMatchStream } from '../hooks/useMatchStream';
import { PredictionPanel } from './PredictionPanel';
import { LeaderboardCard } from './LeaderboardCard';
import { FanChatPanel } from './FanChatPanel';
import { AiCommentaryFeed } from './AiCommentaryFeed';
import { AskTheMatchPanel } from './AskTheMatchPanel';
import { InningsSummaryCard } from './InningsSummaryCard';

interface ScorecardSnapshot {
  matchId: string;
  title: string;
  status: string;
  inningsNumber?: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  remainingLegalBalls?: number;
  lastSeq: number;
  recentBalls: Array<{
    seq: number;
    batterRuns: number;
    extraRuns: number;
    extraType: string;
    totalRuns: number;
    isWicket: boolean;
  }>;
}

const STATUS_STYLE: Record<WsConnectionState, { label: string; className: string }> = {
  LIVE: {
    label: 'LIVE',
    className: 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]',
  },
  CONNECTING: {
    label: 'CONNECTING',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  RECONNECTING: {
    label: 'RECONNECTING',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  CATCHING_UP: {
    label: 'CATCHING UP',
    className: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)]',
  },
  OFFLINE: {
    label: 'OFFLINE',
    className: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]',
  },
  ERROR: {
    label: 'ERROR',
    className: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]',
  },
};

function formatBallChip(b: { totalRuns: number; extraType: string; isWicket: boolean }): {
  text: string;
  tone: string;
} {
  if (b.isWicket) {
    return {
      text: 'W',
      tone: 'bg-[var(--kb-danger-soft)] text-[var(--kb-danger)] border-[var(--kb-danger)]/40',
    };
  }
  if (b.extraType === 'wide') {
    return {
      text: `${b.totalRuns}Wd`,
      tone: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border-[var(--kb-warning)]/40',
    };
  }
  if (b.extraType === 'no_ball') {
    return {
      text: `${b.totalRuns}Nb`,
      tone: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border-[var(--kb-warning)]/40',
    };
  }
  if (b.totalRuns === 6) {
    return { text: '6', tone: 'bg-[var(--kb-accent)] text-white border-[var(--kb-accent)]' };
  }
  if (b.totalRuns === 4) {
    return {
      text: '4',
      tone: 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)] border-[var(--kb-accent)]/40',
    };
  }
  return {
    text: String(b.totalRuns),
    tone: 'bg-[var(--kb-surface-muted)] text-[var(--kb-text)] border-[var(--kb-border)]',
  };
}

export function LiveMatchPreview({ matchId = 'demo' }: { matchId?: string }) {
  const [snapshot, setSnapshot] = useState<ScorecardSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Scorecard unavailable (HTTP ${res.status})`);
        return (await res.json()) as ScorecardSnapshot;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (typeof data.totalRuns !== 'number' || typeof data.lastSeq !== 'number') {
          setLoadError('Scorecard data unavailable');
          return;
        }
        setSnapshot((prev) => (prev && prev.lastSeq > data.lastSeq ? prev : data));
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load scorecard');
      });

    return () => controller.abort();
  }, [matchId]);

  // Only open WebSocket AFTER initial scorecard snapshot loads (prevents unnecessary since=0).
  const stream = useMatchStream(matchId, snapshot ? snapshot.lastSeq : null);

  // If replay advances lastSeq without carrying a score snapshot, reconcile from authoritative REST scorecard.
  useEffect(() => {
    if (!snapshot) return;
    if (stream.lastSeq <= snapshot.lastSeq) return;
    if (stream.latestBall?.score) return;

    const controller = new AbortController();
    fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as ScorecardSnapshot;
        if (controller.signal.aborted) return;
        if (typeof data.totalRuns === 'number' && typeof data.lastSeq === 'number') {
          setSnapshot((prev) => (prev && prev.lastSeq > data.lastSeq ? prev : data));
        }
      })
      .catch(() => {
        // Keep existing state on transient reconciliation error.
      });
    return () => controller.abort();
  }, [matchId, snapshot, stream.lastSeq, stream.latestBall?.score]);

  if (loadError) {
    return (
      <section className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6">
        <div className="flex items-center gap-2 text-sm text-[var(--kb-text-muted)]">
          <WifiOff className="h-4 w-4 text-[var(--kb-danger)]" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      </section>
    );
  }

  if (!snapshot) {
    return (
      <section className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6">
        <p className="text-sm text-[var(--kb-text-muted)]">Loading live match scorecard…</p>
      </section>
    );
  }

  const latestScore =
    stream.latestBall?.score && stream.lastSeq >= snapshot.lastSeq
      ? stream.latestBall.score
      : undefined;
  const totalRuns = latestScore?.totalRuns ?? snapshot.totalRuns;
  const wickets = latestScore?.wickets ?? snapshot.wickets;
  const overs = latestScore?.overs ?? snapshot.overs;
  const runRate = latestScore?.runRate ?? snapshot.runRate;
  const inningsNumber = latestScore?.inningsNumber ?? snapshot.inningsNumber ?? 1;
  const currentSeq = Math.max(stream.lastSeq, snapshot.lastSeq);
  const badge = STATUS_STYLE[stream.status];

  // Merge snapshot + streamed deliveries, deduplicated by seq, newest first
  const mergedMap = new Map<
    number,
    BallWsMessage | { seq: number; totalRuns: number; extraType: string; isWicket: boolean }
  >();
  for (const b of snapshot.recentBalls) mergedMap.set(b.seq, b);
  for (const b of stream.balls) mergedMap.set(b.seq, b);
  const recent = [...mergedMap.values()].sort((a, b) => b.seq - a.seq).slice(0, 10);

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="live-match-heading"
        className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
              Innings {inningsNumber} · Match Centre
            </p>
            <h1
              id="live-match-heading"
              className="mt-1 text-xl font-bold tracking-tight text-[var(--kb-text)] sm:text-2xl"
            >
              {snapshot.title}
            </h1>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase ${badge.className}`}
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            {badge.label}
          </span>
        </div>

        <div className="mt-6 flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <p className="text-4xl font-bold tracking-tight text-[var(--kb-text)] sm:text-5xl">
            {totalRuns}/{wickets}
          </p>
          <p className="text-sm font-medium text-[var(--kb-text-muted)] sm:text-base">
            Overs <span className="text-[var(--kb-text)]">{overs}</span>
          </p>
          <p className="text-sm font-medium text-[var(--kb-text-muted)] sm:text-base">
            RR <span className="text-[var(--kb-text)]">{runRate.toFixed(2)}</span>
          </p>
          <p className="font-mono text-xs text-[var(--kb-text-muted)]">seq #{currentSeq}</p>
        </div>

        <div className="mt-6">
          <p className="mb-2 text-xs font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase">
            Recent Deliveries
          </p>
          <div className="flex flex-wrap items-center gap-2" aria-label="Recent deliveries">
            {recent.length === 0 ? (
              <span className="text-xs text-[var(--kb-text-muted)]">
                Waiting for next delivery…
              </span>
            ) : (
              recent.map((b) => {
                const chip = formatBallChip(b);
                return (
                  <span
                    key={b.seq}
                    className={`inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-xs font-semibold ${chip.tone}`}
                  >
                    {chip.text}
                  </span>
                );
              })
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PredictionPanel
          matchId={matchId}
          reconnectCount={stream.reconnectCount}
          lastPredictionLocked={stream.lastPredictionLocked}
          lastOverSettled={stream.lastOverSettled}
        />
        <LeaderboardCard
          matchId={matchId}
          reconnectCount={stream.reconnectCount}
          lastLeaderboardUpdate={stream.lastLeaderboardUpdate}
        />
      </div>

      <InningsSummaryCard matchId={matchId} reconnectCount={stream.reconnectCount} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AiCommentaryFeed
          matchId={matchId}
          reconnectCount={stream.reconnectCount}
          lastCommentaryReady={stream.lastCommentaryReady}
        />
        <AskTheMatchPanel matchId={matchId} />
      </div>

      <FanChatPanel
        matchId={matchId}
        connectionStatus={stream.status}
        reconnectCount={stream.reconnectCount}
        lastChatMessage={stream.lastChatMessage}
      />
    </div>
  );
}
