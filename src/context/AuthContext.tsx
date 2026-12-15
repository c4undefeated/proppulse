import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { fetchMe, SIGNED_OUT, UNAUTHORIZED_EVENT, type Me } from '../lib/auth';

interface AuthState {
  /** null while the first check runs. */
  me: Me | null;
  /** The check itself failed (offline, server error): nothing is assumed about access. */
  error: string | null;
  refresh: () => Promise<Me | null>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const m = await fetchMe();
      setMe(m);
      setError(null);
      return m;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setMe((prev) => prev ?? SIGNED_OUT);
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
    // An API said 401 (session expired, membership ended): re-check, which drops to the home page.
    const onUnauthorized = () => void refresh();
    // Back to the app after checkout or managing the membership in another tab.
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return <AuthCtx.Provider value={{ me, error, refresh }}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
