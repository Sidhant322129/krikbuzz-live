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
    <div className="flex flex-col gap-[18px]">
      {connection.status === 'connected' ? (
        <LiveMatchPreview matchId="demo" />
      ) : (
        <section
          aria-live="polite"
          className="kb-card kb-animate-enter flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            {connection.status === 'loading' ? (
              <>
                <Loader2
                  className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[var(--kb-accent-text)]"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-[15px] font-bold text-[var(--kb-text)]">
                    Checking backend health…
                  </p>
                  <p className="mt-0.5 text-[12px] text-[var(--kb-text-muted)]">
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
                  <p className="text-[15px] font-bold text-[var(--kb-danger)]">
                    Backend Unavailable
                  </p>
                  <p className="mt-0.5 break-words text-[12px] text-[var(--kb-text-muted)]">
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
            className="kb-press inline-flex h-[44px] shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--kb-accent)] px-5 text-[13px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </section>
      )}
    </div>
  );
}
