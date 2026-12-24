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

const devLoginSchema = z.object({
  email: z.string().email().default("sudhanshu@deployx.local"),
  name: z.string().min(1).max(80).default("Sudhanshu Ghosh"),
});

export const authRouter = Router();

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

    const isProd = env.NODE_ENV === "production";
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: isProd ? "none" : "lax",
      secure: isProd,
      maxAge: 24 * 60 * 60 * 1000,
      path: "/",
    });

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
