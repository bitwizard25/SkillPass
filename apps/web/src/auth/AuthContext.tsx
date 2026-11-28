import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { login as apiLogin } from "../api/client";
import type { AuthUser } from "../api/types";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, type DemoAccount } from "./demos";

const STORAGE_KEY = "skillpass.web.session";

type Session = {
  token: string;
  user: AuthUser;
  demoId: string;
  demoMode: boolean;
};

type LoginMeta = {
  demoMode: boolean;
  demoId: string;
};

type AuthState = {
  token: string | null;
  user: AuthUser | null;
  demoId: string;
  demoMode: boolean;
  status: "idle" | "loading" | "error";
  error: string | null;
  login: (email: string, password: string, meta: LoginMeta) => Promise<AuthUser>;
  switchTo: (demoId: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

function readStored(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const stored = readStored();
  const [token, setToken] = useState<string | null>(stored?.token ?? null);
  const [user, setUser] = useState<AuthUser | null>(stored?.user ?? null);
  const [demoId, setDemoId] = useState(stored?.demoId ?? "public");
  const [demoMode, setDemoMode] = useState(stored?.demoMode ?? false);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setToken(null);
    setUser(null);
    setDemoId("public");
    setDemoMode(false);
    setError(null);
    setStatus("idle");
  }, []);

  const login = useCallback(async (email: string, password: string, meta: LoginMeta) => {
    setStatus("loading");
    setError(null);
    try {
      const result = await apiLogin(email, password);
      const session: Session = {
        token: result.token,
        user: result.user,
        demoId: meta.demoId,
        demoMode: meta.demoMode,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      setToken(result.token);
      setUser(result.user);
      setDemoId(meta.demoId);
      setDemoMode(meta.demoMode);
      setStatus("idle");
      return result.user;
    } catch (err) {
      setStatus("error");
      const message = err instanceof Error ? err.message : "Login failed";
      setError(message);
      setToken(null);
      setUser(null);
      setDemoMode(meta.demoMode);
      setDemoId(meta.demoId);
      throw err;
    }
  }, []);

  const switchTo = useCallback(async (id: string) => {
    const account: DemoAccount | undefined = DEMO_ACCOUNTS.find((a) => a.id === id);
    if (!account) return;

    if (account.role === "PUBLIC" || !account.email) {
      localStorage.removeItem(STORAGE_KEY);
      setToken(null);
      setUser(null);
      setDemoId("public");
      setDemoMode(false);
      setError(null);
      setStatus("idle");
      return;
    }

    setStatus("loading");
    setError(null);
    try {
      const result = await apiLogin(account.email, DEMO_PASSWORD);
      const session: Session = {
        token: result.token,
        user: result.user,
        demoId: id,
        demoMode: true,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      setToken(result.token);
      setUser(result.user);
      setDemoId(id);
      setDemoMode(true);
      setStatus("idle");
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Login failed");
      setToken(null);
      setUser(null);
      setDemoId(id);
      setDemoMode(false);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      token,
      user,
      demoId,
      demoMode,
      status,
      error,
      login,
      switchTo,
      logout,
    }),
    [token, user, demoId, demoMode, status, error, login, switchTo, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
