import type { NextFunction, Request, Response } from "express";
import { AppError } from "./errorHandler.js";

export interface AuthenticatedRequest extends Request {
  userId?: string;
}

/**
 * DX-003-R3: Fail-closed authentication boundary for project/deployment APIs.
 * Reads `x-user-id` (placeholder until GitHub App session JWT verification in Sprint 5).
 */
export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const userId = req.header("x-user-id")?.trim();
  if (!userId) {
    next(new AppError("Authentication required", 401, "UNAUTHORIZED"));
    return;
  }
  req.userId = userId;
  next();
}
