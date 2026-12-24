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
  compact?: boolean;
}

export function InningsSummaryCard({
  matchId,
  reconnectCount,
  lastSummaryReady,
  compact = false,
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
    <section aria-labelledby="innings-summary-heading" className="kb-card kb-card-pad">
      <div className="mb-3 flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-full bg-[var(--kb-orange-soft)] text-[var(--kb-warning)]">
          <Sparkles className="size-4" aria-hidden="true" />
        </span>
        <div>
          <h2
            id="innings-summary-heading"
            className="text-[17px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
          >
            Match highlights
          </h2>
          <p className="text-[11.5px] text-[var(--kb-text-muted)]">
            Verified innings summaries &amp; turning points
          </p>
        </div>
      </div>

      <div
        className={
          compact || summaries.length === 1
            ? 'grid grid-cols-1 gap-3'
            : 'grid grid-cols-1 gap-3.5 md:grid-cols-2'
        }
      >
        {summaries.map((s) => (
          <div key={s.inningsId} className="rounded-[18px] bg-[var(--kb-surface-elevated)] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="kb-num text-sm font-extrabold text-[var(--kb-text)]">
                Innings {s.inningsNumber} · {s.totalRuns}/{s.wickets} ({s.overs})
              </p>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase ${
                  s.source === 'ai'
                    ? 'bg-[var(--kb-blue-soft)] text-[var(--kb-blue)]'
                    : 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
                }`}
              >
                {s.source === 'ai' ? 'AI' : 'Verified'}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--kb-text-muted)]">
              {s.summaryText}
            </p>
            <ul className="mt-3 flex flex-col gap-1.5">
              {s.highlights.map((h) => (
                <li
                  key={h}
                  className="flex items-start gap-2 text-xs leading-snug text-[var(--kb-text-secondary)]"
                >
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--kb-accent-text)]"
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
