import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Github, Lock, Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/context/AuthContext";
import { API_BASE_URL, apiFetch } from "@/lib/api";

export function LoginPage() {
  const { user, login, exchangeOAuthCode } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const exchangedRef = useRef(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [providers, setProviders] = useState<{ github: boolean; demo: boolean }>({
    github: false,
    demo: false,
  });

  useEffect(() => {
    const oauthCode = searchParams.get("oauth_code");
    if (oauthCode && !exchangedRef.current) {
      exchangedRef.current = true;
      setSubmitting(true);
      const nonce = sessionStorage.getItem("deployx_oauth_nonce") ?? "";
      sessionStorage.removeItem("deployx_oauth_nonce");
      exchangeOAuthCode(oauthCode, nonce)
        .then(() => navigate("/", { replace: true }))
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : "GitHub sign-in failed. Please try again.");
          setLoadingProviders(false);
          setSubmitting(false);
        });
      return;
    }

    void apiFetch<{ github: boolean; demo: boolean }>("/api/auth/providers")
      .then(setProviders)
      .catch(() => {
        setError("Unable to load authentication providers. Please retry.");
      })
      .finally(() => setLoadingProviders(false));
  }, [searchParams, exchangeOAuthCode, navigate]);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) {
      setError("Please enter both your name and a valid email address.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await login(email.trim(), name.trim());
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Rocket className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl">Sign in to DeployX</CardTitle>
          <CardDescription>
            HTTP-only cookie + CSRF protected control plane session.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loadingProviders ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              Checking sign-in providers...
            </p>
          ) : (
            <>
              {providers.github && (
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => {
                    // DX-008.3 (PT-09): Generate a browser-bound nonce kept in sessionStorage
                    const bytes = new Uint8Array(24);
                    crypto.getRandomValues(bytes);
                    const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
                    sessionStorage.setItem("deployx_oauth_nonce", nonce);
                    window.location.href = `${API_BASE_URL || ""}/api/auth/github?nonce=${encodeURIComponent(nonce)}`;
                  }}
                >
                  <Github className="h-4 w-4" />
                  Continue with GitHub
                </Button>
              )}

              {providers.github && providers.demo && (
                <div className="relative flex items-center py-1 text-xs text-muted-foreground">
                  <span className="flex-1 border-t border-border" />
                  <span className="px-3">or explicitly enabled demo mode</span>
                  <span className="flex-1 border-t border-border" />
                </div>
              )}

              {providers.demo && (
                <form onSubmit={onSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="name">
                      Developer Name
                    </label>
                    <input
                      id="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      autoComplete="name"
                      required
                      className="w-full rounded-md border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-zinc-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="email">
                      Email
                    </label>
                    <input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      required
                      className="w-full rounded-md border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-zinc-500"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant={providers.github ? "secondary" : "default"}
                    className="w-full"
                    disabled={submitting}
                  >
                    <Lock className="h-4 w-4" />
                    {submitting ? "Signing in..." : "Continue in Demo Mode"}
                  </Button>
                </form>
              )}

              {!providers.github && !providers.demo && (
                <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-300">
                  No sign-in provider is configured on this server. Configure GitHub OAuth to enable login.
                </p>
              )}

              {error && <p className="text-center text-xs text-rose-400">{error}</p>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
