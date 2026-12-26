import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { authApi, type AuthMe } from '../api/auth';
import { queryClient } from '../lib/queryClient';

type Ctx = {
  auth: AuthMe | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
};

const C = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthMe | null>(null);
  const [loading, setLoading] = useState(true);
  const currentUserId = useRef<number | null>(null);

  const clearSessionData = useCallback(() => {
    currentUserId.current = null;
    queryClient.clear();
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await authApi.me();
      const nextAuth = data.user.panel_access || data.user.is_superuser ? data : null;
      const nextUserId = nextAuth?.user.id ?? null;

      // Query data belongs to a single authenticated identity. Never carry one user's
      // cached business data into another user's session.
      if (currentUserId.current !== nextUserId) {
        queryClient.clear();
        currentUserId.current = nextUserId;
      }
      setAuth(nextAuth);
    } catch {
      if (currentUserId.current !== null) clearSessionData();
      setAuth(null);
    } finally {
      setLoading(false);
    }
  }, [clearSessionData]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      clearSessionData();
      setAuth(null);
    }
  }, [clearSessionData]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => {
      clearSessionData();
      setAuth(null);
    };
    window.addEventListener('dario:unauthorized', onUnauthorized);
    return () => window.removeEventListener('dario:unauthorized', onUnauthorized);
  }, [clearSessionData]);

  const can = useCallback((permission: string) => (
    !!auth && (auth.user.is_superuser || auth.permissions.includes('*') || auth.permissions.includes(permission))
  ), [auth]);

  const value = useMemo(() => ({ auth, loading, refresh, logout, can }), [auth, loading, refresh, logout, can]);
  return <C.Provider value={value}>{children}</C.Provider>;
}

export function useAuth() {
  const value = useContext(C);
  if (!value) throw new Error('AuthProvider missing');
  return value;
}
