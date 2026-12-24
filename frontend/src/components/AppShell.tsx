import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useParams } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  ChevronDown,
  ClipboardList,
  LogOut,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Sparkles,
  Sun,
  Target,
  Trophy,
  User,
  X,
} from 'lucide-react';
import type { Theme } from '../hooks/useTheme';
import { useAuth } from '../context/AuthContext';
import { BrandMark } from './BrandMark';

interface AppShellProps {
  theme: Theme;
  onToggleTheme: () => void;
  children: ReactNode;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function AppShell({ theme, onToggleTheme, children }: AppShellProps) {
  const { user, logout, sessionWarning, retryRestore } = useAuth();
  const location = useLocation();
  const params = useParams<{ matchId?: string }>();
  const matchId = params.matchId ?? 'demo';
  const isAuthPage = location.pathname === '/login' || location.pathname === '/signup';

  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);

  const primaryNav = [
    { to: '/', label: 'Live', end: true, matchMatch: `/matches/${matchId}` },
    { to: `/matches/${matchId}/scorecard`, label: 'Scorecard' },
    { to: `/matches/${matchId}/commentary`, label: 'Commentary' },
    { to: `/matches/${matchId}/analytics`, label: 'Analytics' },
    { to: `/matches/${matchId}/predictions`, label: 'Predict' },
    { to: `/matches/${matchId}/leaderboard`, label: 'Leaderboard' },
    { to: `/matches/${matchId}/chat`, label: 'Chat' },
  ];

  // Compact desktop fallback at lg (1024-1279px): show top 5 + More dropdown so header never crowds
  const compactPrimaryNav = primaryNav.slice(0, 5);
  const compactOverflowNav = primaryNav.slice(5);

  const isAskActive = location.pathname === `/matches/${matchId}/ask`;
  const isLiveActive = location.pathname === '/' || location.pathname === `/matches/${matchId}`;
  const isMobileMoreActive =
    location.pathname.endsWith('/commentary') ||
    location.pathname.endsWith('/analytics') ||
    location.pathname.endsWith('/leaderboard') ||
    location.pathname.endsWith('/ask');

  useEffect(() => {
    setMenuOpen(false);
    setMoreOpen(false);
    setMobileMoreOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen && !moreOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, moreOpen]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMoreOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileMoreOpen]);

  const navPillClass = (active: boolean) =>
    `kb-press whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-bold transition-colors ${
      active
        ? 'bg-[var(--kb-text)] text-[var(--kb-surface)]'
        : 'text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]'
    }`;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--kb-bg)] text-[var(--kb-text)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-[var(--kb-accent)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--kb-accent-ink)]"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--kb-border)]/70 bg-[var(--kb-bg)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-[64px] max-w-[var(--kb-container-max)] items-center justify-between gap-2 px-3 sm:h-[68px] sm:gap-3 sm:px-5 lg:px-6">
          <Link
            to="/"
            className="kb-press flex min-w-0 shrink-0 items-center gap-2 rounded-full py-1 text-[18px] font-bold tracking-[-0.04em] text-[var(--kb-text)] sm:text-[20px]"
          >
            <BrandMark size={30} className="shrink-0 sm:size-[32px]" />
            <span className="truncate leading-none">
              Krikbuzz <span className="text-[var(--kb-accent-text)]">Live</span>
            </span>
          </Link>

          {/* Desktop Navigation — Full pill bar on xl+, compact + More on lg */}
          {!isAuthPage && (
            <nav
              aria-label="Match centre pages"
              className="hidden items-center gap-0.5 rounded-full border border-[var(--kb-nav-border)] bg-[var(--kb-nav-bg)] p-1 backdrop-blur-sm lg:flex"
            >
              {/* Full set on xl+ */}
              <div className="hidden items-center gap-0.5 xl:flex">
                {primaryNav.map((item) => {
                  const forceLive = item.label === 'Live' && isLiveActive;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => navPillClass(forceLive || isActive)}
                    >
                      {item.label}
                    </NavLink>
                  );
                })}
              </div>

              {/* Compact set + More on lg (1024-1279px) */}
              <div className="flex items-center gap-0.5 xl:hidden">
                {compactPrimaryNav.map((item) => {
                  const forceLive = item.label === 'Live' && isLiveActive;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => navPillClass(forceLive || isActive)}
                    >
                      {item.label}
                    </NavLink>
                  );
                })}
                <div className="relative" ref={moreRef}>
                  <button
                    type="button"
                    aria-expanded={moreOpen}
                    aria-haspopup="menu"
                    onClick={() => setMoreOpen((v) => !v)}
                    className={`kb-press inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-bold transition-colors ${
                      moreOpen || compactOverflowNav.some((item) => location.pathname === item.to)
                        ? 'bg-[var(--kb-text)] text-[var(--kb-surface)]'
                        : 'text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]'
                    }`}
                  >
                    More
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {moreOpen && (
                    <div
                      role="menu"
                      className="kb-animate-popover absolute right-0 mt-2 w-44 origin-top-right rounded-[18px] border border-[var(--kb-border)] bg-[var(--kb-surface)] p-1.5 shadow-[var(--kb-shadow-lg)]"
                    >
                      {compactOverflowNav.map((item) => (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          role="menuitem"
                          onClick={() => setMoreOpen(false)}
                          className={({ isActive }) =>
                            `block rounded-xl px-3 py-2 text-[13px] font-bold transition-colors ${
                              isActive
                                ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
                                : 'text-[var(--kb-text)] hover:bg-[var(--kb-surface-elevated)]'
                            }`
                          }
                        >
                          {item.label}
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Distinct Ask AI accent pill */}
              <NavLink
                to={`/matches/${matchId}/ask`}
                className={`kb-press ml-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition-colors ${
                  isAskActive
                    ? 'bg-[var(--kb-accent)] text-[var(--kb-accent-ink)]'
                    : 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)] hover:bg-[var(--kb-accent)] hover:text-[var(--kb-accent-ink)]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Ask AI
              </NavLink>
            </nav>
          )}

          {/* Right Controls: Theme Toggle + Account / Auth */}
          <nav
            aria-label="Account and appearance"
            className="flex shrink-0 items-center gap-1.5 sm:gap-2"
          >
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="kb-press inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)] dark:hover:text-[var(--kb-lime)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-[17px] w-[17px]" aria-hidden="true" />
              ) : (
                <Moon className="h-[17px] w-[17px]" aria-hidden="true" />
              )}
            </button>

            {user ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  aria-label={`Account menu for ${user.name}`}
                  onClick={() => setMenuOpen((o) => !o)}
                  className="kb-press inline-flex h-[38px] items-center gap-2 rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-2.5 text-[13px] font-bold text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)] dark:hover:text-[var(--kb-lime)] sm:px-3"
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
                    className="kb-animate-popover absolute right-0 mt-2 w-56 origin-top-right rounded-[20px] border border-[var(--kb-border)] bg-[var(--kb-surface)] p-2.5 shadow-[var(--kb-shadow-lg)]"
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
            ) : (
              <>
                <Link
                  to="/login"
                  className="kb-press inline-flex h-[38px] items-center justify-center rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3.5 text-[12.5px] font-bold text-[var(--kb-text)] shadow-[var(--kb-shadow-sm)] hover:bg-[var(--kb-lime-soft)] hover:text-[var(--kb-lime-ink)] dark:hover:text-[var(--kb-lime)]"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="kb-press hidden h-[38px] items-center justify-center rounded-full bg-[var(--kb-accent)] px-4 text-[12.5px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] sm:inline-flex"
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
        className="mx-auto w-full max-w-[var(--kb-container-max)] flex-1 px-3 pt-3 pb-5 sm:px-5 sm:pt-4 sm:pb-6 lg:px-6"
      >
        {children}
      </main>

      <footer className="mt-auto border-t border-[var(--kb-border)]/70 pb-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] lg:pb-3">
        <div className="mx-auto flex max-w-[var(--kb-container-max)] flex-col gap-1 px-3 py-3 text-xs text-[var(--kb-text-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-5 lg:px-6">
          <div className="flex items-center gap-2">
            <BrandMark size={18} />
            <span className="font-bold text-[var(--kb-text-secondary)]">Krikbuzz Live</span>
            <span aria-hidden="true">·</span>
            <span>Real-time cricket match centre</span>
          </div>
          <p className="text-xs text-[var(--kb-text-muted)]">
            Live scores, commentary, analytics &amp; over predictions
          </p>
        </div>
      </footer>

      {/* Mobile / Tablet Bottom Navigation (<lg) */}
      {!isAuthPage && (
        <>
          <nav
            aria-label="Mobile match navigation"
            className="fixed right-0 bottom-0 left-0 z-30 grid grid-cols-5 border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/96 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md lg:hidden"
          >
            {[
              { to: '/', label: 'Live', Icon: Activity, active: isLiveActive },
              {
                to: `/matches/${matchId}/scorecard`,
                label: 'Scorecard',
                Icon: ClipboardList,
                active: location.pathname.endsWith('/scorecard'),
              },
              {
                to: `/matches/${matchId}/predictions`,
                label: 'Predict',
                Icon: Target,
                active: location.pathname.endsWith('/predictions'),
              },
              {
                to: `/matches/${matchId}/chat`,
                label: 'Chat',
                Icon: MessageSquare,
                active: location.pathname.endsWith('/chat'),
              },
            ].map(({ to, label, Icon, active }) => (
              <NavLink
                key={to}
                to={to}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ${
                  active ? 'text-[var(--kb-accent-text)]' : 'text-[var(--kb-text-muted)]'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="kb-animate-nav-indicator absolute top-0 h-[3px] w-8 origin-center rounded-full bg-[var(--kb-accent)]"
                  />
                )}
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}

            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              aria-expanded={mobileMoreOpen}
              aria-haspopup="dialog"
              className={`relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ${
                isMobileMoreActive || mobileMoreOpen
                  ? 'text-[var(--kb-accent-text)]'
                  : 'text-[var(--kb-text-muted)]'
              }`}
            >
              {(isMobileMoreActive || mobileMoreOpen) && (
                <span
                  aria-hidden="true"
                  className="kb-animate-nav-indicator absolute top-0 h-[3px] w-8 origin-center rounded-full bg-[var(--kb-accent)]"
                />
              )}
              <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>More</span>
            </button>
          </nav>

          {/* Accessible Mobile "More" Bottom Sheet */}
          {mobileMoreOpen && (
            <div
              className="fixed inset-0 z-50 flex items-end bg-black/55 backdrop-blur-xs lg:hidden"
              role="presentation"
              onClick={(e) => {
                if (e.target === e.currentTarget) setMobileMoreOpen(false);
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="More match views"
                className="kb-animate-popover w-full rounded-t-[24px] border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] shadow-[var(--kb-shadow-lg)]"
              >
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-[17px] font-bold text-[var(--kb-text)]">More match views</h2>
                  <button
                    type="button"
                    onClick={() => setMobileMoreOpen(false)}
                    aria-label="Close more views menu"
                    className="kb-press inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--kb-surface-elevated)] text-[var(--kb-text)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { to: `/matches/${matchId}/commentary`, label: 'Commentary', Icon: Activity },
                    { to: `/matches/${matchId}/analytics`, label: 'Analytics', Icon: BarChart3 },
                    { to: `/matches/${matchId}/leaderboard`, label: 'Leaderboard', Icon: Trophy },
                    {
                      to: `/matches/${matchId}/ask`,
                      label: 'Ask AI',
                      Icon: Sparkles,
                      accent: true,
                    },
                  ].map(({ to, label, Icon, accent }) => (
                    <Link
                      key={to}
                      to={to}
                      onClick={() => setMobileMoreOpen(false)}
                      className={`kb-press flex min-h-[56px] items-center gap-3 rounded-2xl px-4 py-3 text-[14px] font-bold ${
                        accent
                          ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
                          : 'bg-[var(--kb-surface-elevated)] text-[var(--kb-text)]'
                      }`}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span>{label}</span>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
