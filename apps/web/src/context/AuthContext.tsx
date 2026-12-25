import { useContext, createContext, useEffect, useState, type ReactNode } from "react";
import { apiFetch, setCsrfToken, type ApiUser } from "@/lib/api";

interface AuthContextValue {
  user: ApiUser | null;
  loading: boolean;
  login: (email: string, name: string) => Promise<void>;
  exchangeOAuthCode: (code: string, nonce: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ user: ApiUser; csrfToken: string }>("/api/auth/me")
      .then((res) => {
        setCsrfToken(res.csrfToken);
        setUser(res.user);
      })
      .catch(() => {
        setCsrfToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = async (email: string, name: string) => {
    const res = await apiFetch<{ user: ApiUser; csrfToken: string }>("/api/auth/dev-login", {
      method: "POST",
      body: JSON.stringify({ email, name }),
    });
    setCsrfToken(res.csrfToken);
    setUser(res.user);
  };

  const exchangeOAuthCode = async (code: string, nonce: string) => {
    const res = await apiFetch<{ user: ApiUser; csrfToken: string }>("/api/auth/exchange", {
      method: "POST",
      body: JSON.stringify({ code, nonce }),
    });
    setCsrfToken(res.csrfToken);
    setUser(res.user);
  };

  const logout = async () => {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setCsrfToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, exchangeOAuthCode, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
