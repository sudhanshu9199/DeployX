import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/requireAuth.js";
import {
  createSessionToken,
  isAllowedOrigin,
  revokeSession,
  SESSION_COOKIE_NAME,
} from "../services/sessionAuth.js";

const OAUTH_STATE_COOKIE = "deployx_oauth_state";
const OAUTH_NONCE_COOKIE = "deployx_oauth_nonce";
const OAUTH_CODE_TTL_MS = 60 * 1000; // 60 seconds, single-use
const pendingOAuthCodes = new Map<
  string,
  { userId: string; email: string; name: string; clientNonce: string; exp: number }
>();

const devLoginSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(80),
});

export const authRouter = Router();

function isGitHubOAuthConfigured(): boolean {
  return Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.GITHUB_OAUTH_CALLBACK_URL);
}

function setSessionCookie(res: import("express").Response, token: string): void {
  const isProd = env.NODE_ENV === "production";
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    maxAge: 24 * 60 * 60 * 1000,
    path: "/",
  });
}

authRouter.get("/providers", (_req, res) => {
  res.status(200).json({
    github: isGitHubOAuthConfigured(),
    demo: env.NODE_ENV !== "production" || env.ENABLE_DEMO_LOGIN === "true",
  });
});

/**
 * Initiates GitHub OAuth with a cryptographic `state` parameter stored in an HTTP-only cookie.
 */
authRouter.get("/github", (req, res, next) => {
  if (!isGitHubOAuthConfigured()) {
    next(new AppError("GitHub OAuth is not configured on this server", 501, "OAUTH_NOT_CONFIGURED"));
    return;
  }

  // DX-008.3 (PT-09): Bind OAuth transaction to the initiating browser's nonce
  const clientNonce = typeof req.query.nonce === "string" ? req.query.nonce.trim() : "";
  if (clientNonce.length < 16 || clientNonce.length > 128) {
    next(new AppError("Missing or invalid OAuth browser nonce", 400, "INVALID_OAUTH_NONCE"));
    return;
  }

  const state = crypto.randomBytes(24).toString("base64url");
  const isProd = env.NODE_ENV === "production";
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    maxAge: 10 * 60 * 1000,
    path: "/",
  });
  res.cookie(OAUTH_NONCE_COOKIE, clientNonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    maxAge: 10 * 60 * 1000,
    path: "/",
  });

  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID!,
    redirect_uri: env.GITHUB_OAUTH_CALLBACK_URL!,
    scope: "read:user user:email",
    state,
  });

  res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
});

/**
 * Handles GitHub OAuth callback: verifies `state` (timingSafeEqual), exchanges `code`,
 * upserts User by `githubUserId`, issues signed HTTP-only session cookie, and redirects to dashboard.
 */
authRouter.get("/github/callback", async (req, res, next) => {
  try {
    if (!isGitHubOAuthConfigured()) {
      throw new AppError("GitHub OAuth is not configured", 501, "OAUTH_NOT_CONFIGURED");
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const storedState = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;
    const storedNonce = req.cookies?.[OAUTH_NONCE_COOKIE] as string | undefined;
    res.clearCookie(OAUTH_STATE_COOKIE, { path: "/" });
    res.clearCookie(OAUTH_NONCE_COOKIE, { path: "/" });

    if (!code || !state || !storedState || !storedNonce) {
      throw new AppError("Missing OAuth code, state, or browser nonce", 400, "INVALID_OAUTH_STATE");
    }

    const a = Buffer.from(state, "utf8");
    const b = Buffer.from(storedState, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new AppError("OAuth state mismatch", 403, "INVALID_OAUTH_STATE");
    }

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: env.GITHUB_OAUTH_CALLBACK_URL,
      }),
    });

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new AppError("Failed to exchange GitHub OAuth code", 401, "OAUTH_EXCHANGE_FAILED");
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "DeployX-Control-Plane",
    };

    const profileRes = await fetch("https://api.github.com/user", { headers: ghHeaders });
    if (!profileRes.ok) {
      throw new AppError("Failed to fetch GitHub profile", 502, "GITHUB_PROFILE_FAILED");
    }
    const profile = (await profileRes.json()) as {
      id: number;
      login: string;
      name: string | null;
      email: string | null;
    };

    let email = profile.email;
    if (!email) {
      const emailsRes = await fetch("https://api.github.com/user/emails", { headers: ghHeaders });
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>;
        const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
        email = primary?.email ?? null;
      }
    }

    const resolvedEmail = email ?? `${profile.login}@users.noreply.github.com`;
    const resolvedName = profile.name ?? profile.login;
    const githubUserId = String(profile.id);

    const user = await prisma.user.upsert({
      where: { githubUserId },
      update: { name: resolvedName, email: resolvedEmail },
      create: {
        githubUserId,
        email: resolvedEmail,
        name: resolvedName,
      },
      select: { id: true, email: true, name: true },
    });

    const { token } = createSessionToken({
      id: user.id,
      email: user.email,
      name: user.name ?? resolvedName,
    });

    // Store a short-lived single-use exchange code so the frontend can redeem it
    // via a SAME-ORIGIN proxy request (/api/auth/exchange), setting a FIRST-PARTY
    // cookie that Brave Shields / Safari ITP / Incognito will never block.
    const exchangeCode = crypto.randomBytes(24).toString("base64url");
    pendingOAuthCodes.set(exchangeCode, {
      userId: user.id,
      email: user.email,
      name: user.name ?? resolvedName,
      clientNonce: storedNonce,
      exp: Date.now() + OAUTH_CODE_TTL_MS,
    });

    setSessionCookie(res, token);
    res.redirect(`${env.FRONTEND_URL.replace(/\/$/, "")}/login?oauth_code=${encodeURIComponent(exchangeCode)}`);
  } catch (err) {
    next(err);
  }
});

// Helper exported for isolated login-CSRF unit tests (DX-008.3 / PT-09)
export function registerOAuthExchangeForTest(
  code: string,
  entry: { userId: string; email: string; name: string; clientNonce: string; exp: number }
): void {
  pendingOAuthCodes.set(code, entry);
}

authRouter.post("/exchange", (req, res, next) => {
  if (!isAllowedOrigin(req.header("origin"))) {
    next(new AppError("Cross-origin exchange rejected", 403, "INVALID_ORIGIN"));
    return;
  }

  const code = typeof req.body?.code === "string" ? req.body.code : "";
  const nonce = typeof req.body?.nonce === "string" ? req.body.nonce : "";
  const entry = code ? pendingOAuthCodes.get(code) : undefined;
  if (code) pendingOAuthCodes.delete(code); // Strictly single-use

  if (!entry || Date.now() > entry.exp) {
    next(new AppError("Invalid or expired OAuth exchange code", 401, "INVALID_OAUTH_CODE"));
    return;
  }

  // DX-008.3 (PT-09): Verify code is redeemed by the exact browser that initiated OAuth
  const providedBuf = Buffer.from(nonce, "utf8");
  const expectedBuf = Buffer.from(entry.clientNonce, "utf8");
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    next(new AppError("OAuth browser nonce mismatch", 403, "INVALID_OAUTH_NONCE"));
    return;
  }

  const { token, session } = createSessionToken({
    id: entry.userId,
    email: entry.email,
    name: entry.name,
  });

  // Set as first-party cookie when redeemed through Vercel /api/* rewrite
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    maxAge: 24 * 60 * 60 * 1000,
    path: "/",
  });

  res.status(200).json({
    user: { id: entry.userId, email: entry.email, name: entry.name },
    csrfToken: session.csrfToken,
  });
});

/**
 * Local development session sign-in (disabled in production; replaced by GitHub OAuth + state verification).
 */
authRouter.post("/dev-login", async (req, res, next) => {
  try {
    if (env.NODE_ENV === "production" && env.ENABLE_DEMO_LOGIN !== "true") {
      throw new AppError("Dev login is disabled in production", 403, "DEV_LOGIN_DISABLED");
    }
    if (!isAllowedOrigin(req.header("origin"))) {
      throw new AppError("Cross-origin request rejected", 403, "INVALID_ORIGIN");
    }

    const parsed = devLoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError("Invalid login details", 400, "INVALID_PAYLOAD");
    }

    const user = await prisma.user.upsert({
      where: { email: parsed.data.email },
      update: { name: parsed.data.name },
      create: {
        email: parsed.data.email,
        name: parsed.data.name,
      },
      select: { id: true, email: true, name: true },
    });

    const { token, session } = createSessionToken({
      id: user.id,
      email: user.email,
      name: user.name ?? parsed.data.name,
    });

    setSessionCookie(res, token);

    res.status(200).json({
      user: { id: user.id, email: user.email, name: session.name },
      csrfToken: session.csrfToken,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", requireAuth, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  res.status(200).json({
    user: { id: s.userId, email: s.email, name: s.name },
    csrfToken: s.csrfToken,
  });
});

authRouter.post("/logout", requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.session) {
    revokeSession(req.session.jti);
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
  res.status(200).json({ status: "logged_out" });
});
