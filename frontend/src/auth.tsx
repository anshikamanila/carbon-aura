import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { auth } from "./api";
import type { Principal } from "./types";

interface AuthState {
  user: Principal | null;
  loading: boolean;
  setUser: (p: Principal | null) => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Principal | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setUser(await auth.me().catch(() => null));
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
    const out = () => setUser(null);
    window.addEventListener("cl:signed-out", out);
    return () => window.removeEventListener("cl:signed-out", out);
  }, [refresh]);

  const signOut = useCallback(async () => {
    await auth.logout().catch(() => undefined);
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, loading, setUser, refresh, signOut }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
