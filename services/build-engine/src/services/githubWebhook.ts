import crypto from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";

export const ZERO_SHA = "0000000000000000000000000000000000000000";

export const githubPushPayloadSchema = z.object({
  ref: z.string().min(1),
  after: z.string().regex(/^[0-9a-f]{40}$/i, "Expected a 40-character commit SHA"),
  deleted: z.boolean().optional().default(false),
  repository: z.object({
    full_name: z.string().min(1),
    clone_url: z.string().url(),
  }),
});

export type GitHubPushPayload = z.infer<typeof githubPushPayloadSchema>;

/**
 * Verifies GitHub's `X-Hub-Signature-256` header using HMAC SHA-256
 * and constant-time comparison (`crypto.timingSafeEqual`).
 */
export function verifyGitHubSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  secret: string = env.GITHUB_WEBHOOK_SECRET
): boolean {
  if (!rawBody || !signatureHeader) {
    return false;
  }

  const prefix = "sha256=";
  if (!signatureHeader.startsWith(prefix)) {
    return false;
  }

  const providedHex = signatureHeader.slice(prefix.length);
  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");

  const providedBuf = Buffer.from(providedHex, "utf8");
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Extracts branch name from a Git ref (e.g. "refs/heads/main" -> "main").
 */
export function extractBranchName(ref: string): string {
  const prefix = "refs/heads/";
  return ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
}

export function isDeletedBranchEvent(payload: Pick<GitHubPushPayload, "deleted" | "after">): boolean {
  return payload.deleted === true || payload.after === ZERO_SHA;
}
