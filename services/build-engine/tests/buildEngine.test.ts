import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  extractBranchName,
  githubPushPayloadSchema,
  isDeletedBranchEvent,
  verifyGitHubSignature,
  ZERO_SHA,
} from "../src/services/githubWebhook.js";
import { buildImageTag } from "../src/services/dockerBuilder.js";

const SECRET = "test-webhook-secret";

function sign(raw: Buffer, secret = SECRET) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

describe("githubWebhook verification & parsing", () => {
  it("accepts a valid HMAC SHA-256 signature", () => {
    const raw = Buffer.from(JSON.stringify({ hello: "deployx" }));
    expect(verifyGitHubSignature(raw, sign(raw), SECRET)).toBe(true);
  });

  it("rejects an invalid or tampered signature", () => {
    const raw = Buffer.from(JSON.stringify({ hello: "deployx" }));
    const tampered = Buffer.from(JSON.stringify({ hello: "tampered" }));
    expect(verifyGitHubSignature(tampered, sign(raw), SECRET)).toBe(false);
    expect(verifyGitHubSignature(raw, "sha256=deadbeef", SECRET)).toBe(false);
    expect(verifyGitHubSignature(raw, undefined, SECRET)).toBe(false);
  });

  it("extracts branch name from refs/heads/*", () => {
    expect(extractBranchName("refs/heads/main")).toBe("main");
    expect(extractBranchName("refs/heads/feat/dx-002")).toBe("feat/dx-002");
  });

  it("detects deleted branches by flag or zero SHA", () => {
    expect(isDeletedBranchEvent({ deleted: true, after: "a".repeat(40) })).toBe(true);
    expect(isDeletedBranchEvent({ deleted: false, after: ZERO_SHA })).toBe(true);
    expect(isDeletedBranchEvent({ deleted: false, after: "a".repeat(40) })).toBe(false);
  });

  it("validates push payloads strictly with Zod", () => {
    const valid = githubPushPayloadSchema.safeParse({
      ref: "refs/heads/main",
      after: "da77ee78d49dbbdccce814927214f02a832da33d",
      deleted: false,
      repository: {
        full_name: "sudhanshu9199/DeployX",
        clone_url: "https://github.com/sudhanshu9199/DeployX.git",
      },
    });
    expect(valid.success).toBe(true);

    const badSha = githubPushPayloadSchema.safeParse({
      ref: "refs/heads/main",
      after: "not-a-sha",
      repository: {
        full_name: "sudhanshu9199/DeployX",
        clone_url: "https://github.com/sudhanshu9199/DeployX.git",
      },
    });
    expect(badSha.success).toBe(false);
  });
});

describe("dockerBuilder helpers", () => {
  it("sanitizes repository name and tags image with 7-char SHA", () => {
    expect(
      buildImageTag("Sudhanshu9199/DeployX", "da77ee78d49dbbdccce814927214f02a832da33d")
    ).toBe("deployx/sudhanshu9199/deployx:da77ee7");
  });
});
