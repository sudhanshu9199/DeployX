import type { NextFunction, Request, Response } from "express";
import {
  isAllowedOrigin,
  SESSION_COOKIE_NAME,
  type SessionPayload,
  verifyCsrfToken,
  verifySessionToken,
} from "../services/sessionAuth.js";
import { AppError } from "./errorHandler.js";

export interface AuthenticatedRequest extends Request {
  userId?: string;
  session?: SessionPayload;
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * DX-005.1-R1: Authenticates requests via signed HTTP-only session cookie.
 * Enforces Origin validation + CSRF token header on all state-changing requests.
 */
export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = verifySessionToken(token);

  if (!session) {
    next(new AppError("Authentication required", 401, "UNAUTHORIZED"));
    return;
  }

  if (STATE_CHANGING_METHODS.has(req.method)) {
    if (!isAllowedOrigin(req.header("origin"))) {
      next(new AppError("Cross-origin request rejected", 403, "INVALID_ORIGIN"));
      return;
    }
    const csrfHeader = req.header("x-csrf-token");
    if (!verifyCsrfToken(session, csrfHeader)) {
      next(new AppError("Invalid or missing CSRF token", 403, "INVALID_CSRF"));
      return;
    }
  }

  req.session = session;
  req.userId = session.userId;
  next();
}
