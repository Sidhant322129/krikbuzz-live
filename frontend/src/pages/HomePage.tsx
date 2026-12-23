import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { fetchApiHealth } from '../lib/health';
import { LiveMatchPreview } from '../components/LiveMatchPreview';

type ConnectionState =
  { status: 'loading' } | { status: 'connected' } | { status: 'error'; message: string };

export function HomePage() {
  const [connection, setConnection] = useState<ConnectionState>({ status: 'loading' });

  const checkHealth = useCallback(async (signal?: AbortSignal) => {
    setConnection({ status: 'loading' });
    try {
      await fetchApiHealth(signal);
      if (signal?.aborted) return;
      setConnection({ status: 'connected' });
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
    <div className="flex flex-col gap-5">
      {connection.status === 'connected' ? (
        <LiveMatchPreview matchId="demo" />
      ) : (
        <section
          aria-live="polite"
          className="kb-animate-enter flex flex-col gap-4 rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-[var(--kb-shadow-sm)] sm:flex-row sm:items-center sm:justify-between sm:p-6"
        >
          <div className="flex min-w-0 items-start gap-3">
            {connection.status === 'loading' ? (
              <>
                <Loader2
                  className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[var(--kb-warning)]"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-sm font-semibold text-[var(--kb-text)]">
                    Checking backend health…
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--kb-text-muted)]">
                    Connecting to Krikbuzz Live real-time API.
                  </p>
                </div>
              </>
            ) : (
              <>
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--kb-danger)]"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--kb-danger)]">Backend Unavailable</p>
                  <p className="mt-0.5 break-words text-xs text-[var(--kb-text-muted)]">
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
            className="kb-press inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--kb-accent)] px-4 text-sm font-bold text-[#080D16] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </section>
      )}
    </div>
  );
}
