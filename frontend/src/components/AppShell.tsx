import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, LogOut, Moon, Sun, User } from 'lucide-react';
import type { Theme } from '../hooks/useTheme';
import { useAuth } from '../context/AuthContext';
import { useMatchUi } from '../context/MatchUiContext';
import { BrandMark } from './BrandMark';

interface AppShellProps {
  theme: Theme;
  onToggleTheme: () => void;
  children: ReactNode;
}

const DESKTOP_NAV = [
  { id: 'section-live', href: '#section-live', label: 'Live' },
  { id: 'section-scorecard', href: '#section-scorecard', label: 'Scorecard' },
  { id: 'section-analytics', href: '#section-analytics', label: 'Analytics' },
  { id: 'section-predict', href: '#section-predict', label: 'Predict' },
  { id: 'section-chat', href: '#section-chat', label: 'Chat' },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function AppShell({ theme, onToggleTheme, children }: AppShellProps) {
  const { user, logout, sessionWarning, retryRestore } = useAuth();
  const { activeSectionId, setActiveSectionId, focusMode } = useMatchUi();
  const location = useLocation();
  const isHome = location.pathname === '/';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const visibleDesktopNav = focusMode
    ? DESKTOP_NAV.filter((item) => item.id === 'section-live')
    : DESKTOP_NAV;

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
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-[var(--kb-accent)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--kb-accent-ink)]"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 bg-[var(--kb-bg)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-[68px] max-w-[1220px] items-center justify-between gap-2 px-3.5 sm:h-[78px] sm:gap-4 sm:px-6">
          <Link
            to="/"
            className="kb-press flex min-w-0 shrink-0 items-center gap-2 rounded-full py-1 text-[19px] font-bold tracking-[-0.04em] text-[var(--kb-text)] sm:text-[22px]"
          >
            <BrandMark size={30} className="shrink-0 sm:h-[34px] sm:w-[34px]" />
            <span className="truncate leading-none">
              Krikbuzz <span className="text-[var(--kb-accent-text)]">Live</span>
            </span>
          </Link>

          {isHome && (
            <nav
              aria-label="Match sections"
              className="hidden items-center gap-1 rounded-full border border-[var(--kb-nav-border)] bg-[var(--kb-nav-bg)] p-[5px] backdrop-blur-sm lg:flex"
            >
              {visibleDesktopNav.map((item) => {
                const isActive = activeSectionId === item.id;
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => setActiveSectionId(item.id)}
                    className={`kb-press rounded-full px-4 py-2 text-[13px] font-bold transition-colors ${
                      isActive
                        ? 'bg-[var(--kb-text)] text-[var(--kb-surface)]'
                        : 'text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]'
                    }`}
                  >
                    {item.label}
                  </a>
                );
              })}
            </nav>
          )}

          <nav
            aria-label="Primary navigation"
            className="flex shrink-0 items-center gap-1.5 sm:gap-2"
          >
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="kb-press inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-[var(--kb-surface)] text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-[18px] w-[18px]" aria-hidden="true" />
              ) : (
                <Moon className="h-[18px] w-[18px]" aria-hidden="true" />
              )}
            </button>

            {user ? (
              <div className="flex items-center gap-1.5 sm:gap-2" ref={menuRef}>
                <div className="relative">
                  <button
                    type="button"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={() => setMenuOpen((o) => !o)}
                    className="kb-press inline-flex h-[40px] items-center gap-2 rounded-full bg-[var(--kb-surface)] px-2.5 text-[13px] font-bold text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)] sm:px-3"
                  >
                    <span
                      aria-hidden="true"
                      className="kb-face-mint flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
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
                      className="kb-animate-enter absolute right-0 mt-2 w-56 rounded-[20px] bg-[var(--kb-surface)] p-2.5 shadow-[var(--kb-shadow-lg)]"
                    >
                      <div className="border-b border-[var(--kb-border)] px-2.5 py-2">
                        <p className="truncate text-xs font-bold text-[var(--kb-text)]">
                          {user.name}
                        </p>
                        <p className="truncate text-xs text-[var(--kb-text-muted)]">{user.email}</p>
                        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[var(--kb-accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--kb-accent-text)] capitalize">
                          <User className="h-3 w-3" aria-hidden="true" />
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
                        className="mt-1.5 flex w-full items-center gap-2 rounded-full px-3 py-2 text-xs font-bold text-[var(--kb-danger)] hover:bg-[var(--kb-danger-soft)]"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        Sign out
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={logout}
                  aria-label="Sign out"
                  className="kb-press inline-flex h-[40px] items-center gap-1.5 rounded-full bg-[var(--kb-surface)] px-3 text-[13px] font-bold text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-danger-soft)] hover:text-[var(--kb-danger)]"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden lg:inline">Sign out</span>
                </button>
              </div>
            ) : (
              <>
                <Link
                  to="/login"
                  className="kb-press inline-flex h-[40px] items-center justify-center rounded-full bg-[var(--kb-surface)] px-4 text-[13px] font-bold text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)]"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="kb-press hidden h-[40px] items-center justify-center rounded-full bg-[var(--kb-accent)] px-4 text-[13px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] sm:inline-flex"
                >
                  Sign up
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      {sessionWarning && (
        <div
          role="status"
          className="bg-[var(--kb-warning-soft)] px-4 py-2 text-center text-xs font-semibold text-[var(--kb-warning)]"
        >
          <span>{sessionWarning}</span>{' '}
          {!user && (
            <button type="button" onClick={retryRestore} className="font-bold underline">
              Retry
            </button>
          )}
        </div>
      )}

      <main
        id="main-content"
        className="mx-auto w-full max-w-[1220px] flex-1 px-3.5 pt-1 pb-8 sm:px-6 sm:pt-2 sm:pb-10"
      >
        {children}
      </main>

      <footer className="pb-[calc(env(safe-area-inset-bottom,0px)+4.75rem)] md:pb-6">
        <div className="mx-auto flex max-w-[1220px] flex-col gap-1 px-3.5 py-4 text-xs text-[var(--kb-text-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-2">
            <BrandMark size={18} />
            <span className="font-bold text-[var(--kb-text-secondary)]">Krikbuzz Live</span>
            <span aria-hidden="true">·</span>
            <span>Real-time cricket match centre</span>
          </div>
          <p className="text-xs text-[var(--kb-text-muted)]">
            Live scores, commentary &amp; over predictions
          </p>
        </div>
      </footer>
    </div>
  );
}
