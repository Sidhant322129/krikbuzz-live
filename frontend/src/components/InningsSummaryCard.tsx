import { useEffect, useState } from 'react';
import { CheckCircle2, Sparkles } from 'lucide-react';
import type {
  InningsSummariesResponse,
  InningsSummary,
  InningsSummaryReadyWsMessage,
} from '@krikbuzz/shared';

interface InningsSummaryCardProps {
  matchId: string;
  reconnectCount: number;
  lastSummaryReady?: InningsSummaryReadyWsMessage | null;
}

export function InningsSummaryCard({
  matchId,
  reconnectCount,
  lastSummaryReady,
}: InningsSummaryCardProps) {
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/matches/${encodeURIComponent(matchId)}/summaries`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as InningsSummariesResponse;
        if (!controller.signal.aborted) setSummaries(data.summaries);
      })
      .catch(() => {
        // Optional G2 panel; stay quiet on transient errors.
      });
    return () => controller.abort();
  }, [matchId, reconnectCount, lastSummaryReady?.inningsId]);

  if (summaries.length === 0) return null;

  return (
    <section
      aria-labelledby="innings-summary-heading"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        Innings Summaries
      </p>
      <h2 id="innings-summary-heading" className="mt-0.5 text-lg font-bold text-[var(--kb-text)]">
        Grounded Match Highlights
      </h2>
      <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
        {summaries.map((s) => (
          <div
            key={s.inningsId}
            className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[var(--kb-text)]">
                Innings {s.inningsNumber} · {s.totalRuns}/{s.wickets} ({s.overs})
              </p>
              <span className="rounded bg-[var(--kb-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--kb-text-muted)] uppercase">
                {s.source === 'ai' ? 'AI' : 'Verified'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--kb-text-muted)]">{s.summaryText}</p>
            <ul className="mt-2.5 flex flex-col gap-1.5">
              {s.highlights.map((h) => (
                <li
                  key={h}
                  className="flex items-start gap-2 text-xs leading-snug text-[var(--kb-text)]"
                >
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--kb-accent)]"
                    aria-hidden="true"
                  />
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
