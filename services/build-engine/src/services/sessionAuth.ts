import crypto from "node:crypto";
import { env } from "../config/env.js";

export const SESSION_COOKIE_NAME = "deployx_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface SessionPayload {
  jti: string;
  userId: string;
  email: string;
  name: string;
  csrfToken: string;
  exp: number;
}

// MVP server-side revocation list (use Redis SETEX in multi-replica production)
const revokedJtis = new Set<string>();

function getSessionSecret(): string {
  return env.SESSION_SECRET;
}

function signData(data: string): string {
  return crypto.createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
}

export function createSessionToken(user: {
  id: string;
  email: string;
  name: string;
}): { token: string; session: SessionPayload } {
  const session: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.id,
    email: user.email,
    name: user.name,
    csrfToken: crypto.randomBytes(24).toString("base64url"),
    exp: Date.now() + SESSION_TTL_MS,
  };

  const encoded = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const signature = signData(encoded);
  return { token: `${encoded}.${signature}`, session };
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, signature] = parts;
  const expected = signData(encoded);
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed.jti || !parsed.userId || !parsed.csrfToken || typeof parsed.exp !== "number") {
      return null;
    }
    if (Date.now() > parsed.exp || revokedJtis.has(parsed.jti)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSession(jti: string): void {
  revokedJtis.add(jti);
}

export function verifyCsrfToken(session: SessionPayload, provided: string | undefined): boolean {
  if (!provided) return false;
  const a = Buffer.from(session.csrfToken, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  // Requests without Origin (same-origin curl/server tests) pass; browsers always send Origin on cross-origin POST
  if (!origin) return true;
  const allowed = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
  return allowed.includes(origin);
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return undefined;
}
