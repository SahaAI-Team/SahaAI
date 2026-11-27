import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, extractErrorMessage, getAccessToken, setAccessToken, setRefreshToken } from "../lib/api";
import { useI18n } from "../i18n";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem("sahaai_user");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [booting, setBooting] = useState(true);
  const { setLang } = useI18n();

  const persistUser = useCallback((nextUser) => {
    setUser(nextUser);
    if (nextUser) {
      localStorage.setItem("sahaai_user", JSON.stringify(nextUser));
    } else {
      localStorage.removeItem("sahaai_user");
    }
  }, []);

  // On first load, if we have a token, confirm it (and refresh it if it's stale).
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (!getAccessToken()) {
        setBooting(false);
        return;
      }
      try {
        const { data } = await api.get("/auth/me");
        if (!cancelled) persistUser(data.data);
      } catch {
        if (!cancelled) {
          setAccessToken(null);
          persistUser(null);
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback(
    async ({ email, password }) => {
      try {
        const { data } = await api.post("/auth/login", { email, password });
        setAccessToken(data.data.accessToken);
        setRefreshToken(data.data.refreshToken);
        persistUser(data.data.user);
        // the account's language wins on a new device
        if (data.data.user?.preferred_language) setLang(data.data.user.preferred_language);
        return { ok: true, user: data.data.user };
      } catch (error) {
        return { ok: false, message: extractErrorMessage(error) };
      }
    },
    [persistUser, setLang],
  );

  const register = useCallback(async (payload) => {
    try {
      await api.post("/auth/register", payload);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: extractErrorMessage(error) };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      // proceed with local cleanup regardless
    }
    setAccessToken(null);
    setRefreshToken(null);
    persistUser(null);
  }, [persistUser]);

  // Merge fresh fields (e.g. preferred_language) into the stored user
  const updateUser = useCallback((patch) => setUser((u) => {
    const next = u ? { ...u, ...patch } : u;
    try {
      if (next) localStorage.setItem("sahaai_user", JSON.stringify(next));
    } catch {
      // ignore
    }
    return next;
  }), []);

  const value = useMemo(
    () => ({ user, booting, login, register, logout, updateUser, isAuthed: Boolean(user) }),
    [user, booting, login, register, logout, updateUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
