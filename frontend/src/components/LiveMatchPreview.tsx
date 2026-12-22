import { useEffect, useState } from 'react';
import { Radio, WifiOff } from 'lucide-react';
import type { BallWsMessage, WsConnectionState } from '@krikbuzz/shared';
import { useMatchStream } from '../hooks/useMatchStream';

interface ScorecardSnapshot {
  matchId: string;
  title: string;
  status: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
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
        setSnapshot(data);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load scorecard');
      });

    return () => controller.abort();
  }, [matchId]);

  const initialSeq = snapshot?.lastSeq ?? 0;
  const stream = useMatchStream(matchId, initialSeq);

  if (loadError) {
    return (
      <section className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5">
        <div className="flex items-center gap-2 text-sm text-[var(--kb-text-muted)]">
          <WifiOff className="h-4 w-4 text-[var(--kb-danger)]" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      </section>
    );
  }

  if (!snapshot) {
    return null;
  }

  const latestScore = stream.latestBall?.score;
  const totalRuns = latestScore?.totalRuns ?? snapshot.totalRuns;
  const wickets = latestScore?.wickets ?? snapshot.wickets;
  const overs = latestScore?.overs ?? snapshot.overs;
  const runRate = latestScore?.runRate ?? snapshot.runRate;
  const currentSeq = Math.max(stream.lastSeq, snapshot.lastSeq);
  const badge = STATUS_STYLE[stream.status];

  const recent: Array<
    BallWsMessage | { seq: number; totalRuns: number; extraType: string; isWicket: boolean }
  > =
    stream.balls.length > 0
      ? stream.balls.slice(0, 8)
      : [...snapshot.recentBalls].reverse().slice(0, 8);

  return (
    <section
      aria-labelledby="live-match-heading"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="live-match-heading"
          className="text-sm font-semibold tracking-tight text-[var(--kb-text)] sm:text-base"
        >
          {snapshot.title}
        </h2>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide uppercase ${badge.className}`}
        >
          <Radio className="h-3 w-3" aria-hidden="true" />
          {badge.label}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <p className="text-3xl font-bold tracking-tight text-[var(--kb-text)] sm:text-4xl">
          {totalRuns}/{wickets}
        </p>
        <p className="text-sm font-medium text-[var(--kb-text-muted)]">
          Overs <span className="text-[var(--kb-text)]">{overs}</span>
        </p>
        <p className="text-sm font-medium text-[var(--kb-text-muted)]">
          RR <span className="text-[var(--kb-text)]">{runRate.toFixed(2)}</span>
        </p>
        <p className="font-mono text-xs text-[var(--kb-text-muted)]">seq #{currentSeq}</p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="Recent deliveries">
        {recent.length === 0 ? (
          <span className="text-xs text-[var(--kb-text-muted)]">Waiting for next delivery…</span>
        ) : (
          recent.map((b) => {
            const chip = formatBallChip(b);
            return (
              <span
                key={b.seq}
                className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-semibold ${chip.tone}`}
              >
                {chip.text}
              </span>
            );
          })
        )}
      </div>
    </section>
  );
}
