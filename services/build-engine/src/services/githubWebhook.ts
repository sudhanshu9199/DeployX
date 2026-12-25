import crypto from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";

export const ZERO_SHA = "0000000000000000000000000000000000000000";
const REPO_NAME_REGEX = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const GITHUB_PATH_REGEX = /^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(\.git)?$/;

/**
 * DX-008.1 (PT-07): Strictly validates GitHub HTTPS clone URLs.
 * - Rejects non-HTTPS, non-github.com hosts, IP addresses, and URL user-info (user:pass@).
 * - Optionally verifies owner/repo matches `expectedFullName`.
 */
export function isValidGitHubCloneUrl(cloneUrl: string, expectedFullName?: string): boolean {
  try {
    const parsed = new URL(cloneUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname.toLowerCase() !== "github.com") return false;
    if (parsed.port !== "") return false;
    if (parsed.username !== "" || parsed.password !== "") return false;

    const match = GITHUB_PATH_REGEX.exec(parsed.pathname);
    if (!match) return false;

    const extracted = `${match[1]}/${match[2]}`.toLowerCase();
    if (expectedFullName && extracted !== expectedFullName.toLowerCase()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const githubPushPayloadSchema = z
  .object({
    ref: z.string().min(1),
    after: z.string().regex(/^[0-9a-f]{40}$/i, "Expected a 40-character commit SHA"),
    deleted: z.boolean().optional().default(false),
    repository: z.object({
      full_name: z.string().regex(REPO_NAME_REGEX, "Expected owner/repo format"),
      clone_url: z.string().url(),
    }),
  })
  .refine((p) => isValidGitHubCloneUrl(p.repository.clone_url, p.repository.full_name), {
    message: "repository.clone_url must be an https://github.com URL matching repository.full_name",
    path: ["repository", "clone_url"],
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
