import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Activity, LogOut, Moon, Sun, User } from 'lucide-react';
import type { Theme } from '../hooks/useTheme';
import { useAuth } from '../context/AuthContext';

interface AppShellProps {
  theme: Theme;
  onToggleTheme: () => void;
  children: ReactNode;
}

export function AppShell({ theme, onToggleTheme, children }: AppShellProps) {
  const { user, logout, sessionWarning, retryRestore } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-[var(--kb-bg)] text-[var(--kb-text)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[var(--kb-accent)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-6">
          <Link
            to="/"
            className="flex min-w-0 items-center gap-2 rounded-lg py-1 text-base font-bold tracking-tight text-[var(--kb-text)] sm:gap-2.5 sm:text-lg"
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--kb-accent)] text-white shadow-sm sm:h-9 sm:w-9"
            >
              <Activity className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <span className="truncate">
              Krikbuzz <span className="text-[var(--kb-accent)]">Live</span>
            </span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="flex shrink-0 items-center gap-1.5 sm:gap-2"
          >
            {user ? (
              <>
                <span className="hidden items-center gap-1.5 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1.5 text-xs font-medium text-[var(--kb-text)] sm:inline-flex">
                  <User className="h-3.5 w-3.5 text-[var(--kb-accent)]" aria-hidden="true" />
                  <span className="max-w-28 truncate">{user.name}</span>
                  <span className="rounded bg-[var(--kb-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
                    {user.role}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Sign out"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 text-xs font-semibold text-[var(--kb-text)] transition-colors hover:border-[var(--kb-danger)] hover:text-[var(--kb-danger)] sm:h-10 sm:px-3 sm:text-sm"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 text-xs font-semibold text-[var(--kb-text)] transition-colors hover:border-[var(--kb-accent)] sm:h-10 sm:px-3.5 sm:text-sm"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="hidden h-10 items-center justify-center rounded-lg bg-[var(--kb-accent)] px-3.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)] sm:inline-flex"
                >
                  Sign up
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text)] transition-colors hover:border-[var(--kb-accent)] sm:h-10 sm:w-10"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </nav>
        </div>
      </header>

      {sessionWarning && (
        <div
          role="status"
          className="border-b border-[var(--kb-warning)]/30 bg-[var(--kb-warning-soft)] px-4 py-2 text-center text-xs text-[var(--kb-warning)]"
        >
          <span>{sessionWarning}</span>{' '}
          {!user && (
            <button type="button" onClick={retryRestore} className="font-semibold underline">
              Retry
            </button>
          )}
        </div>
      )}

      <main
        id="main-content"
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12"
      >
        {children}
      </main>

      <footer className="border-t border-[var(--kb-border)] bg-[var(--kb-surface)]">
        <div className="mx-auto flex max-w-5xl flex-col gap-1 px-4 py-5 text-xs text-[var(--kb-text-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>Krikbuzz Live — Phase 2.2 Auth &amp; Foundation</span>
          <span>Live match engine, WebSockets, predictions &amp; AI arrive in Phases 3–5.</span>
        </div>
      </footer>
    </div>
  );
}
