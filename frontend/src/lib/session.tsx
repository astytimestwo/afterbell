// Operator session. Signed-out visitors can read everything; signing in unlocks
// the write actions (submit a report, tick a task, draft an alert).

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { apiGet, apiPost } from "./api";

type Session = {
  operator: boolean;
  loginAvailable: boolean;
  ready: boolean;
  login: (passcode: string) => Promise<void>;
  logout: () => Promise<void>;
};

const SessionContext = createContext<Session>({
  operator: false,
  loginAvailable: false,
  ready: false,
  login: async () => {},
  logout: async () => {},
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [operator, setOperator] = useState(false);
  const [loginAvailable, setLoginAvailable] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    apiGet<{ operator: boolean; login_available: boolean }>("/auth/me")
      .then((me) => {
        setOperator(me.operator);
        setLoginAvailable(me.login_available);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const login = useCallback(async (passcode: string) => {
    await apiPost("/auth/login", { passcode });
    setOperator(true);
  }, []);

  const logout = useCallback(async () => {
    await apiPost("/auth/logout");
    setOperator(false);
  }, []);

  const value = useMemo(() => ({ operator, loginAvailable, ready, login, logout }), [operator, loginAvailable, ready, login, logout]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  return useContext(SessionContext);
}
