import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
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
    <div className="flex flex-col gap-6">
      {connection.status === 'connected' && <LiveMatchPreview matchId="demo" />}

      <section
        aria-live="polite"
        className="flex flex-col gap-4 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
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
                  Connecting to Krikbuzz Live API.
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
                  Live backend verified at {connection.checkedAt}.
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
                <p className="text-sm font-semibold text-[var(--kb-danger)]">Backend Unavailable</p>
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
      </section>
    </div>
  );
}
