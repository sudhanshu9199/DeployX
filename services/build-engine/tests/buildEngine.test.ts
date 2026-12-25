import crypto from "node:crypto";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/config/db.js";
import { AppError } from "../src/middleware/errorHandler.js";
import * as buildQueue from "../src/services/buildQueue.js";
import {
  extractBranchName,
  githubPushPayloadSchema,
  isDeletedBranchEvent,
  isValidGitHubCloneUrl,
  verifyGitHubSignature,
  ZERO_SHA,
} from "../src/services/githubWebhook.js";
import { assertSafeCloneInputs, buildImageTag } from "../src/services/dockerBuilder.js";
import { registerOAuthExchangeForTest } from "../src/routes/auth.route.js";
import { runCommand } from "../src/services/processRunner.js";
import {
  buildHardenedRunArgs,
  buildTraefikLabels,
  RUNTIME_NETWORK,
} from "../src/services/containerRuntime.js";
import {
  createSessionToken,
  isAllowedOrigin,
  revokeSession,
  verifyCsrfToken,
  verifySessionToken,
} from "../src/services/sessionAuth.js";
import { decryptSecret, encryptSecret } from "../src/services/secrets.js";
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
    vi.spyOn(prisma.webhookEvent, "create").mockResolvedValue({ id: "wh_1" } as never);
    vi.spyOn(prisma.webhookEvent, "update").mockResolvedValue({ id: "wh_1" } as never);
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

  it("returns 200 duplicate when PostgreSQL enforces UNIQUE(provider, deliveryId) (DX-003-R2)", async () => {
    vi.spyOn(prisma.webhookEvent, "create").mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.19.3",
      })
    );
    const queueSpy = vi.spyOn(buildQueue, "enqueueBuildJob");

    const raw = JSON.stringify(VALID_PUSH);
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-pg-dup",
        "X-Hub-Signature-256": sign(raw),
      },
      body: raw,
    });

    expect(res.status).toBe(200);
    expect(queueSpy).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests to /api/deployments with 401 (DX-003-R3)", async () => {
    const res = await fetch(`${baseUrl}/api/deployments`);
    expect(res.status).toBe(401);
  });
});

describe("Sprint 4: Traefik v3 dynamic subdomain routing & health checks", () => {
  it("emits valid Traefik v3 Host, TLS, and /health labels for a safe subdomain", () => {
    const labels = buildTraefikLabels("dx-proj1", "myapp", 3000);
    expect(labels).toContain("traefik.enable=true");
    expect(labels).toContain("traefik.http.routers.dx-proj1.rule=Host(`myapp.localhost`)");
    expect(labels).toContain("traefik.http.routers.dx-proj1.tls=true");
    expect(labels).toContain("traefik.http.services.dx-proj1.loadbalancer.healthcheck.path=/health");
  });

  it("rejects invalid subdomains to prevent Traefik rule injection", () => {
    expect(() => buildTraefikLabels("dx-proj1", "bad` || PathPrefix(`/`)", 3000)).toThrow();
    expect(() => buildTraefikLabels("dx-proj1", "-starts-with-dash", 3000)).toThrow();
  });

  it("validates baseDomain allowlist and supports custom/null healthPath (DX-004-R2 & R3)", () => {
    expect(() => buildTraefikLabels("dx-proj1", "myapp", 3000, "evil.example.com")).toThrow();
    const custom = buildTraefikLabels("dx-proj1", "myapp", 3000, "localhost", "/api/ready");
    expect(custom).toContain("traefik.http.services.dx-proj1.loadbalancer.healthcheck.path=/api/ready");
    const tcpFallback = buildTraefikLabels("dx-proj1", "myapp", 3000, "localhost", null);
    expect(tcpFallback.join(" ")).not.toContain("healthcheck.path");
  });
});

describe("Sprint 5: Signed sessions, CSRF protection & revocation (DX-005.1-R1)", () => {
  it("creates, verifies, rejects tampered, and revokes signed session tokens", () => {
    const { token, session } = createSessionToken({
      id: "user_1",
      email: "sudhanshu@deployx.local",
      name: "Sudhanshu",
    });

    expect(verifySessionToken(token)?.userId).toBe("user_1");
    expect(verifySessionToken(`${token}tampered`)).toBeNull();
    expect(verifyCsrfToken(session, session.csrfToken)).toBe(true);
    expect(verifyCsrfToken(session, "wrong-csrf")).toBe(false);
    expect(isAllowedOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedOrigin("https://evil.example.com")).toBe(false);

    revokeSession(session.jti);
    expect(verifySessionToken(token)).toBeNull();
  });
});

describe("Pen-test: Deploy DoS guard, SSRF restriction & auth boundary", () => {
  let server: Server;
  let baseUrl: string;
  let cookieHeader: string;
  let csrfToken: string;

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    const { token, session } = createSessionToken({
      id: "pentest_user",
      email: "pentest@deployx.local",
      name: "Pen Tester",
    });
    cookieHeader = `deployx_session=${token}`;
    csrfToken = session.csrfToken;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks duplicate deploy while another deployment is in flight (409 DEPLOYMENT_IN_PROGRESS)", async () => {
    vi.spyOn(prisma.project, "findFirst").mockResolvedValue({
      id: "proj_1",
      userId: "pentest_user",
      name: "strawberry-dashboard",
      repoFullName: "sudhanshu9199/Strawberry-Dashboard",
      cloneUrl: "https://github.com/sudhanshu9199/Strawberry-Dashboard.git",
      defaultBranch: "main",
      contextPath: ".",
    } as never);
    vi.spyOn(prisma.deployment, "findFirst").mockResolvedValue({
      id: "dep_running",
      status: "PREPARING",
    } as never);

    const res = await fetch(`${baseUrl}/api/projects/proj_1/deploy`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("DEPLOYMENT_IN_PROGRESS");
  });

  it("rejects SSRF / path-traversal repoFullName and non-GitHub cloneUrl (400)", async () => {
    const res = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        name: "evil-app",
        repoFullName: "../../admin/secrets",
        cloneUrl: "https://169.254.169.254/latest/meta-data/",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("rejects state-changing deploy without CSRF token (403 INVALID_CSRF)", async () => {
    const res = await fetch(`${baseUrl}/api/projects/proj_1/deploy`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
      },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(403);
  });

  it("rejects unauthenticated deploy request (401 UNAUTHORIZED)", async () => {
    const res = await fetch(`${baseUrl}/api/projects/proj_1/deploy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(401);
  });

  it("DX-008.1 (PT-07): rejects arbitrary HTTPS, IP, user-info, and mismatched GitHub clone URLs", () => {
    expect(
      isValidGitHubCloneUrl("https://github.com/sudhanshu9199/DeployX.git", "sudhanshu9199/DeployX")
    ).toBe(true);
    expect(isValidGitHubCloneUrl("https://evil.com/sudhanshu9199/DeployX.git")).toBe(false);
    expect(isValidGitHubCloneUrl("https://169.254.169.254/owner/repo.git")).toBe(false);
    expect(isValidGitHubCloneUrl("https://github.com@evil.com/owner/repo.git")).toBe(false);
    expect(isValidGitHubCloneUrl("https://github.com.evil.com/owner/repo.git")).toBe(false);
    expect(
      isValidGitHubCloneUrl("https://github.com/attacker/other.git", "sudhanshu9199/DeployX")
    ).toBe(false);
    expect(() =>
      assertSafeCloneInputs(
        "https://evil.com/sudhanshu9199/DeployX.git",
        "da77ee78d49dbbdccce814927214f02a832da33d",
        "sudhanshu9199/DeployX"
      )
    ).toThrow();
  });

  it("DX-008.1 (PT-07): forged/mismatched clone_url webhook never reaches build queue", async () => {
    vi.spyOn(prisma.webhookEvent, "create").mockResolvedValue({ id: "wh_evil" } as never);
    vi.spyOn(prisma.webhookEvent, "update").mockResolvedValue({ id: "wh_evil" } as never);
    const queueSpy = vi.spyOn(buildQueue, "enqueueBuildJob");
    const raw = JSON.stringify({
      ...VALID_PUSH,
      repository: {
        full_name: "sudhanshu9199/DeployX",
        clone_url: "https://evil.example.com/sudhanshu9199/DeployX.git",
      },
    });
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "deliv-evil-clone",
        "X-Hub-Signature-256": sign(raw),
      },
      body: raw,
    });
    expect(res.status).toBe(400);
    expect(queueSpy).not.toHaveBeenCalled();
  });

  it("DX-008.2 (PT-08): returns 409 when DB partial unique index triggers P2002 on concurrent deploy", async () => {
    vi.spyOn(prisma.project, "findFirst").mockResolvedValue({
      id: "proj_race",
      userId: "pentest_user",
      name: "race-app",
      repoFullName: "sudhanshu9199/DeployX",
      cloneUrl: "https://github.com/sudhanshu9199/DeployX.git",
      defaultBranch: "main",
      contextPath: ".",
    } as never);
    vi.spyOn(prisma.deployment, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.deployment, "create").mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.19.3",
      })
    );

    const res = await fetch(`${baseUrl}/api/projects/proj_race/deploy`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ commitSha: "da77ee78d49dbbdccce814927214f02a832da33d" }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("DEPLOYMENT_IN_PROGRESS");
  });

  it("DX-008.3 (PT-09): exchange code created in Browser A cannot be redeemed by Browser B", async () => {
    registerOAuthExchangeForTest("code-browser-a", {
      userId: "attacker_1",
      email: "attacker@example.com",
      name: "Attacker",
      clientNonce: "browser-a-secret-nonce-123456",
      exp: Date.now() + 60_000,
    });

    const res = await fetch(`${baseUrl}/api/auth/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "code-browser-a",
        nonce: "browser-b-wrong-nonce-999999",
      }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_OAUTH_NONCE");
  });

  it("DX-008.4 (PT-10A): legacy POST /api/deployments is removed (404)", async () => {
    const res = await fetch(`${baseUrl}/api/deployments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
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

describe("Sprint 3: AES-256-GCM secrets & hardened container args", () => {
  const TEST_KEY = "a".repeat(64);

  it("encrypts and decrypts secrets with unique random IV per call", () => {
    const s1 = encryptSecret("super-secret-db-url", 2, TEST_KEY);
    const s2 = encryptSecret("super-secret-db-url", 2, TEST_KEY);

    expect(s1.iv).not.toBe(s2.iv);
    expect(s1.keyVersion).toBe(2);
    expect(s1.encryptedValue).not.toBe("super-secret-db-url");
    expect(decryptSecret(s1, TEST_KEY)).toBe("super-secret-db-url");
    expect(decryptSecret(s2, TEST_KEY)).toBe("super-secret-db-url");
  });

  it("rejects tampered ciphertext via GCM authTag", () => {
    const s = encryptSecret("my-api-key", 1, TEST_KEY);
    const tampered = { ...s, authTag: Buffer.alloc(16, 1).toString("base64") };
    expect(() => decryptSecret(tampered, TEST_KEY)).toThrow();
  });

  it("generates hardened docker run args with log rotation and isolated network", () => {
    const { args } = buildHardenedRunArgs({
      deploymentId: "dep_1234567890",
      projectId: "proj_abc",
      imageTag: "deployx/sudhanshu9199/deployx:da77ee7",
      hostPort: 3101,
    });

    expect(args).toContain(RUNTIME_NETWORK);
    expect(args).toContain("--read-only");
    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--security-opt=no-new-privileges:true");
    expect(args).toContain("max-size=10m");
    expect(args).toContain("max-file=3");
    expect(args.join(" ")).not.toContain("docker.sock");
  });
});
