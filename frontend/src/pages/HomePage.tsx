import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Loader2,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { fetchApiHealth } from '../lib/health';
import { LiveMatchPreview } from '../components/LiveMatchPreview';

type ConnectionState =
  | { status: 'loading' }
  | { status: 'connected'; checkedAt: string }
  | { status: 'error'; message: string };

export function HomePage() {
  const [connection, setConnection] = useState<ConnectionState>({ status: 'loading' });

  const checkHealth = useCallback(async (signal?: AbortSignal) => {
    setConnection({ status: 'loading' });
    try {
      await fetchApiHealth(signal);
      if (signal?.aborted) return;
      setConnection({
        status: 'connected',
        checkedAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      if (signal?.aborted) return;
      const message =
        err instanceof Error ? err.message : 'Unable to reach the backend health endpoint.';
      setConnection({ status: 'error', message });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkHealth(controller.signal);
    return () => controller.abort();
  }, [checkHealth]);

  return (
    <div className="flex flex-col gap-6 sm:gap-8">
      <section className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--kb-accent-soft)] px-3 py-1 text-xs font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
          Foundation Ready
        </div>

        <h1 className="mt-4 text-2xl font-bold tracking-tight text-[var(--kb-text)] sm:text-4xl">
          Real-time cricket, built for reliability.
        </h1>

        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--kb-text-muted)] sm:text-base">
          Krikbuzz Live is a mobile-first, AI-powered cricket match centre. This Phase 1.2 shell
          verifies live connectivity to the backend{' '}
          <code className="rounded bg-[var(--kb-surface-muted)] px-1.5 py-0.5 font-mono text-xs text-[var(--kb-text)]">
            GET /api/health
          </code>{' '}
          endpoint with no simulated scores or mock data.
        </p>

        <div
          aria-live="polite"
          className="mt-6 flex flex-col gap-4 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
        >
          <div className="flex min-w-0 items-start gap-3">
            {connection.status === 'loading' && (
              <>
                <Loader2
                  className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[var(--kb-warning)]"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-sm font-semibold text-[var(--kb-text)]">
                    Checking backend health…
                  </p>
                  <p className="text-xs text-[var(--kb-text-muted)]">
                    Requesting GET /api/health from the server.
                  </p>
                </div>
              </>
            )}

            {connection.status === 'connected' && (
              <>
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--kb-accent)]"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-sm font-semibold text-[var(--kb-accent)]">API Connected</p>
                  <p className="text-xs text-[var(--kb-text-muted)]">
                    Verified exact {'{ "status": "ok" }'} response at {connection.checkedAt}.
                  </p>
                </div>
              </>
            )}

            {connection.status === 'error' && (
              <>
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--kb-danger)]"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--kb-danger)]">
                    Backend Unavailable
                  </p>
                  <p className="break-words text-xs text-[var(--kb-text-muted)]">
                    {connection.message}
                  </p>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => void checkHealth()}
            disabled={connection.status === 'loading'}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--kb-accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      </section>

      {connection.status === 'connected' && <LiveMatchPreview matchId="demo" />}

      <section aria-labelledby="roadmap-heading" className="flex flex-col gap-3">
        <h2
          id="roadmap-heading"
          className="text-sm font-semibold tracking-wide text-[var(--kb-text-muted)] uppercase"
        >
          Planned Modules (Not Yet Implemented)
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5">
            <Database className="h-5 w-5 text-[var(--kb-accent)]" aria-hidden="true" />
            <h3 className="mt-3 text-sm font-semibold text-[var(--kb-text)]">
              Auth &amp; Scoring Engine
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--kb-text-muted)]">
              Phase 2: Supabase PostgreSQL schema, JWT RBAC, and pure cricket rules engine.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5">
            <Radio className="h-5 w-5 text-[var(--kb-accent)]" aria-hidden="true" />
            <h3 className="mt-3 text-sm font-semibold text-[var(--kb-text)]">
              Resilient WebSockets
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--kb-text-muted)]">
              Phase 3: Monotonic sequenced feed with gap-free replay-to-live recovery.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5">
            <Cpu className="h-5 w-5 text-[var(--kb-accent)]" aria-hidden="true" />
            <h3 className="mt-3 text-sm font-semibold text-[var(--kb-text)]">
              Predictions &amp; Gemini AI
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--kb-text-muted)]">
              Phases 4–5: Locked over predictions, moderated chat, commentary, and Ask the Match.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
