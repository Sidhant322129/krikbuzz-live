import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthResponse, PublicUser } from '@krikbuzz/shared';
import { ApiClientError, fetchMeApi } from '../lib/auth';

const TOKEN_STORAGE_KEY = 'krikbuzz-access-token';

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  isRestoring: boolean;
  sessionWarning: string | null;
  setSession: (auth: AuthResponse) => void;
  logout: () => void;
  retryRestore: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(readStoredToken);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [isRestoring, setIsRestoring] = useState<boolean>(() => Boolean(readStoredToken()));
  const [sessionWarning, setSessionWarning] = useState<string | null>(null);
  const [restoreTick, setRestoreTick] = useState(0);

  const logout = useCallback(() => {
    writeStoredToken(null);
    setToken(null);
    setUser(null);
    setSessionWarning(null);
    setIsRestoring(false);
  }, []);

  const setSession = useCallback((auth: AuthResponse) => {
    // Always clear previous user state cleanly on login / account switch.
    writeStoredToken(auth.token);
    setToken(auth.token);
    setUser(auth.user);
    setSessionWarning(null);
    setIsRestoring(false);
  }, []);

  const retryRestore = useCallback(() => {
    setRestoreTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!token || user) {
      setIsRestoring(false);
      return;
    }

    const controller = new AbortController();
    setIsRestoring(true);
    setSessionWarning(null);

    fetchMeApi(token, controller.signal)
      .then((me) => {
        if (controller.signal.aborted) return;
        setUser(me);
        setSessionWarning(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiClientError && err.status === 401) {
          // Only clear session on real HTTP 401 — never on transient network errors.
          writeStoredToken(null);
          setToken(null);
          setUser(null);
          setSessionWarning('Your session has expired. Please sign in again.');
        } else {
          setSessionWarning('Unable to verify session right now. Check your connection.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsRestoring(false);
        }
      });

    return () => controller.abort();
  }, [token, user, restoreTick]);

  return (
    <AuthContext.Provider
      value={{ user, token, isRestoring, sessionWarning, setSession, logout, retryRestore }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
