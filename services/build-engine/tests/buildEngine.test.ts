import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/middleware/errorHandler.js";
import * as buildQueue from "../src/services/buildQueue.js";
import { buildImageTag } from "../src/services/dockerBuilder.js";
import {
  extractBranchName,
  githubPushPayloadSchema,
  isDeletedBranchEvent,
  verifyGitHubSignature,
  ZERO_SHA,
} from "../src/services/githubWebhook.js";
import { runCommand } from "../src/services/processRunner.js";
import { createApp } from "../src/app.js";

const SECRET = process.env.GITHUB_WEBHOOK_SECRET ?? "dev-secret-change-me";

function sign(raw: string, secret = SECRET) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

const VALID_PUSH = {
  ref: "refs/heads/main",
  after: "da77ee78d49dbbdccce814927214f02a832da33d",
  deleted: false,
  repository: {
    full_name: "sudhanshu9199/DeployX",
    clone_url: "https://github.com/sudhanshu9199/DeployX.git",
  },
};

describe("Finding 2: Unit checks (webhook crypto, parsing & image tag)", () => {
  it("accepts a valid HMAC SHA-256 signature", () => {
    const raw = Buffer.from(JSON.stringify({ hello: "deployx" }));
    expect(verifyGitHubSignature(raw, sign(raw.toString(), "test-secret"), "test-secret")).toBe(true);
  });

  it("rejects invalid, tampered, or missing signatures", () => {
    const raw = Buffer.from(JSON.stringify({ hello: "deployx" }));
    const tampered = Buffer.from(JSON.stringify({ hello: "tampered" }));
    expect(verifyGitHubSignature(tampered, sign(raw.toString(), "test-secret"), "test-secret")).toBe(false);
    expect(verifyGitHubSignature(raw, "sha256=deadbeef", "test-secret")).toBe(false);
    expect(verifyGitHubSignature(raw, undefined, "test-secret")).toBe(false);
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
    expect(githubPushPayloadSchema.safeParse(VALID_PUSH).success).toBe(true);
    expect(githubPushPayloadSchema.safeParse({ ...VALID_PUSH, after: "bad-sha" }).success).toBe(false);
  });

  it("sanitizes repository name and tags image with 7-char SHA", () => {
    expect(
      buildImageTag("Sudhanshu9199/DeployX", "da77ee78d49dbbdccce814927214f02a832da33d")
    ).toBe("deployx/sudhanshu9199/deployx:da77ee7");
  });
});

describe("Finding 2: HTTP webhook integration scenarios", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 202 Accepted on a valid signed push event", async () => {
    vi.spyOn(buildQueue, "enqueueBuildJob").mockResolvedValue({
      jobId: "deliv-1",
      duplicate: false,
    });

    const raw = JSON.stringify(VALID_PUSH);
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-1",
        "X-Hub-Signature-256": sign(raw),
      },
      body: raw,
    });

    expect(res.status).toBe(202);
    const body = (await res.json()) as { status: string; jobId: string };
    expect(body.status).toBe("queued");
    expect(body.jobId).toBe("deliv-1");
  });

  it("returns 401 on an invalid webhook signature", async () => {
    const raw = JSON.stringify(VALID_PUSH);
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-bad-sig",
        "X-Hub-Signature-256": "sha256=invalid",
      },
      body: raw,
    });

    expect(res.status).toBe(401);
  });

  it("returns 200 duplicate without re-queuing when deliveryId was already queued", async () => {
    vi.spyOn(buildQueue, "enqueueBuildJob").mockResolvedValue({
      jobId: "deliv-dup",
      duplicate: true,
    });

    const raw = JSON.stringify(VALID_PUSH);
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-dup",
        "X-Hub-Signature-256": sign(raw),
      },
      body: raw,
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("duplicate");
  });

  it("returns 200 ignored for deleted branch pushes", async () => {
    const spy = vi.spyOn(buildQueue, "enqueueBuildJob");
    const raw = JSON.stringify({ ...VALID_PUSH, deleted: true, after: ZERO_SHA });
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-deleted",
        "X-Hub-Signature-256": sign(raw),
      },
      body: raw,
    });

    expect(res.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns 503 QUEUE_UNAVAILABLE gracefully when Redis is unavailable", async () => {
    vi.spyOn(buildQueue, "enqueueBuildJob").mockRejectedValue(
      new AppError("Build queue is temporarily unavailable. Please retry.", 503, "QUEUE_UNAVAILABLE")
    );

    const raw = JSON.stringify(VALID_PUSH);
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-redis-down",
        "X-Hub-Signature-256": sign(raw),
      },
      body: raw,
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("QUEUE_UNAVAILABLE");
  });
});

describe("Finding 1 & 2: Process timeout & termination", () => {
  it("terminates a hanging child process when timeoutMs expires", async () => {
    const result = await runCommand(
      process.execPath,
      ["-e", "setTimeout(() => console.log('should-not-finish'), 10000)"],
      { timeoutMs: 250 }
    );

    expect(result.timedOut).toBe(true);
    expect(result.stdout).not.toContain("should-not-finish");
  });
});
