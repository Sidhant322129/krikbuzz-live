import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, LogOut, Moon, Sun, User } from 'lucide-react';
import type { Theme } from '../hooks/useTheme';
import { useAuth } from '../context/AuthContext';
import { BrandMark } from './BrandMark';

interface AppShellProps {
  theme: Theme;
  onToggleTheme: () => void;
  children: ReactNode;
}

const DESKTOP_NAV = [
  { href: '#section-live', label: 'Live' },
  { href: '#section-predict', label: 'Predict' },
  { href: '#section-scorecard', label: 'Scorecard' },
  { href: '#section-analytics', label: 'Analytics' },
  { href: '#section-ask', label: 'Ask AI' },
  { href: '#section-chat', label: 'Chat' },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function AppShell({ theme, onToggleTheme, children }: AppShellProps) {
  const { user, logout, sessionWarning, retryRestore } = useAuth();
  const location = useLocation();
  const isHome = location.pathname === '/';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--kb-bg)] text-[var(--kb-text)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[var(--kb-accent)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#080D16]"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-5 lg:gap-7">
            <Link
              to="/"
              className="kb-press flex min-w-0 shrink-0 items-center gap-2.5 rounded-lg py-1 text-base font-extrabold tracking-tight text-[var(--kb-text)] sm:text-[17px]"
            >
              <BrandMark size={30} className="shrink-0 sm:h-8 sm:w-8" />
              <span className="truncate leading-none">
                Krikbuzz <span className="text-[var(--kb-accent)]">Live</span>
              </span>
            </Link>

            {isHome && (
              <nav
                aria-label="Match sections"
                className="hidden items-center gap-0.5 md:flex lg:gap-1"
              >
                {DESKTOP_NAV.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="kb-press rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface-elevated)] hover:text-[var(--kb-text)] lg:text-[13px]"
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            )}
          </div>

          <nav
            aria-label="Primary navigation"
            className="flex shrink-0 items-center gap-1.5 sm:gap-2"
          >
            {user ? (
              <div className="flex items-center gap-1.5 sm:gap-2" ref={menuRef}>
                <div className="relative">
                  <button
                    type="button"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={() => setMenuOpen((o) => !o)}
                    className="kb-press inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2 text-xs font-semibold text-[var(--kb-text)] hover:border-[var(--kb-border-strong)] sm:h-10 sm:px-2.5"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--kb-accent-soft)] text-[10px] font-bold text-[var(--kb-accent)]"
                    >
                      {getInitials(user.name)}
                    </span>
                    <span className="hidden max-w-28 truncate sm:inline">{user.name}</span>
                    <ChevronDown
                      className={`hidden h-3.5 w-3.5 text-[var(--kb-text-muted)] transition-transform sm:inline ${
                        menuOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {menuOpen && (
                    <div
                      role="menu"
                      className="kb-animate-enter absolute right-0 mt-2 w-56 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] p-2 shadow-[var(--kb-shadow-lg)]"
                    >
                      <div className="border-b border-[var(--kb-border)] px-2.5 py-2">
                        <p className="truncate text-xs font-bold text-[var(--kb-text)]">
                          {user.name}
                        </p>
                        <p className="truncate text-[11px] text-[var(--kb-text-muted)]">
                          {user.email}
                        </p>
                        <span className="mt-1.5 inline-flex items-center gap-1 rounded bg-[var(--kb-accent-soft)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--kb-accent)] uppercase">
                          <User className="h-2.5 w-2.5" aria-hidden="true" />
                          {user.role}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          logout();
                        }}
                        className="mt-1.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-[var(--kb-danger)] hover:bg-[var(--kb-danger-soft)]"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        Sign out
                      </button>
                    </div>
                  )}
                </div>

                {/* Direct Sign out button kept accessible for keyboard & E2E clarity */}
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Sign out"
                  className="kb-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 text-xs font-semibold text-[var(--kb-text)] hover:border-[var(--kb-danger)] hover:text-[var(--kb-danger)] sm:h-10 sm:px-3"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden lg:inline">Sign out</span>
                </button>
              </div>
            ) : (
              <>
                <Link
                  to="/login"
                  className="kb-press inline-flex h-9 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3 text-xs font-semibold text-[var(--kb-text)] hover:border-[var(--kb-border-strong)] sm:h-10 sm:px-3.5 sm:text-sm"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="kb-press hidden h-10 items-center justify-center rounded-lg bg-[var(--kb-accent)] px-3.5 text-sm font-bold text-[#080D16] hover:bg-[var(--kb-accent-hover)] sm:inline-flex"
                >
                  Sign up
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="kb-press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text)] hover:border-[var(--kb-border-strong)] sm:h-10 sm:w-10"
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
          className="border-b border-[var(--kb-warning)]/30 bg-[var(--kb-warning-soft)] px-4 py-2 text-center text-xs font-medium text-[var(--kb-warning)]"
        >
          <span>{sessionWarning}</span>{' '}
          {!user && (
            <button type="button" onClick={retryRestore} className="font-bold underline">
              Retry
            </button>
          )}
        </div>
      )}

      <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 sm:px-6 sm:py-7">
        {children}
      </main>

      <footer className="border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/70 pb-[calc(env(safe-area-inset-bottom,0px)+4rem)] sm:pb-0">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-5 text-xs text-[var(--kb-text-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-2">
            <BrandMark size={20} />
            <span className="font-semibold text-[var(--kb-text-secondary)]">Krikbuzz Live</span>
            <span aria-hidden="true">·</span>
            <span>Real-time cricket match centre</span>
          </div>
          <p className="text-[11px]">
            Deterministic MCC engine · Native WebSockets · Grounded AI · Offline-ready PWA
          </p>
        </div>
      </footer>
    </div>
  );
}
