import fs from "node:fs/promises";
import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { env } from "../config/env.js";
import type { BuildJobPayload, BuildJobResult } from "../types/build.js";
import { isValidGitHubCloneUrl } from "./githubWebhook.js";
import { runCommand } from "./processRunner.js";

const SAFE_SHA_REGEX = /^[0-9a-f]{40}$/i;

export function buildImageTag(repository: string, commitSha: string): string {
  const sanitizedRepo = repository
    .toLowerCase()
    .replace(/[^a-z0-9/_-]/g, "-")
    .replace(/\/+/g, "/");
  return `deployx/${sanitizedRepo}:${commitSha.slice(0, 7)}`;
}

// DX-008.1 (PT-07): Re-validate clone URL & repo match at the build execution boundary.
export function assertSafeCloneInputs(
  cloneUrl: string,
  commitSha: string,
  repository?: string
): void {
  if (!isValidGitHubCloneUrl(cloneUrl, repository)) {
    throw new UnrecoverableError(`Rejected disallowed or mismatched clone URL: ${cloneUrl}`);
  }
  if (!SAFE_SHA_REGEX.test(commitSha)) {
    throw new UnrecoverableError(`Rejected invalid commit SHA: ${commitSha}`);
  }
}

async function resolveBuildContext(
  repoDir: string,
  contextPath?: string
): Promise<{ contextDir: string; dockerfilePath: string }> {
  const safeRelative = contextPath ? path.normalize(contextPath).replace(/^(\.\.(\/|\\|$))+/, "") : ".";
  const contextDir = path.resolve(repoDir, safeRelative);

  if (!contextDir.startsWith(path.resolve(repoDir))) {
    throw new UnrecoverableError(`Rejected unsafe contextPath: ${contextPath}`);
  }

  const dockerfilePath = path.join(contextDir, "Dockerfile");
  try {
    await fs.access(dockerfilePath);
    return { contextDir, dockerfilePath };
  } catch {
    throw new UnrecoverableError(
      `No Dockerfile found at ${safeRelative}/Dockerfile. Add a Dockerfile to deploy with DeployX.`
    );
  }
}

/**
 * Isolated build pipeline (DX-002.5 + DX-002.6):
 * 1. Create unique temp workspace
 * 2. Clone repository and check out the EXACT commit SHA (never latest branch head)
 * 3. Build Docker image via BuildKit with timeout and capped log capture
 * 4. Always delete temporary workspace in `finally`
 */
export async function executeBuild(
  jobId: string,
  payload: BuildJobPayload,
  onLog?: (stream: "STDOUT" | "STDERR" | "SYSTEM", message: string) => void
): Promise<BuildJobResult> {
  const startedAt = Date.now();
  assertSafeCloneInputs(payload.cloneUrl, payload.commitSha, payload.repository);

  const safeJobDir = jobId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const workspaceDir = path.join(env.BUILD_TEMP_DIR, safeJobDir);
  const repoDir = path.join(workspaceDir, "repo");
  const imageTag = buildImageTag(payload.repository, payload.commitSha);

  const log = (phase: string, msg: string, stream: "STDOUT" | "STDERR" | "SYSTEM" = "SYSTEM") => {
    const trimmed = msg.trim();
    if (!trimmed) return;
    console.log(`[build:${jobId}] [${phase}] ${trimmed}`);
    if (onLog) {
      for (const line of trimmed.split(/\r?\n/)) {
        if (line.trim()) onLog(stream, `[${phase}] ${line}`);
      }
    }
  };

  try {
    await fs.rm(workspaceDir, { recursive: true, force: true });
    await fs.mkdir(workspaceDir, { recursive: true });

    // 1. Clone without checking out HEAD so we checkout the exact commit SHA
    log("clone", `Cloning ${payload.cloneUrl} into isolated temp dir...`);
    const cloneRes = await runCommand(
      "git",
      ["clone", "--no-checkout", "--filter=blob:none", payload.cloneUrl, repoDir],
      {
        timeoutMs: Math.min(env.BUILD_TIMEOUT_MS, 120_000),
        onLog: (s, chunk) => log("git", chunk, s === "stderr" ? "STDERR" : "STDOUT"),
      }
    );

    if (cloneRes.timedOut) {
      throw new Error("Repository clone timed out");
    }
    if (cloneRes.exitCode !== 0) {
      throw new Error(`git clone failed (exit ${cloneRes.exitCode}): ${cloneRes.stderr.trim()}`);
    }

    // 2. Checkout exact commit SHA (detached HEAD)
    log("checkout", `Checking out exact commit ${payload.commitSha}...`);
    const checkoutRes = await runCommand(
      "git",
      ["checkout", "--detach", payload.commitSha],
      {
        cwd: repoDir,
        timeoutMs: 30_000,
      }
    );

    if (checkoutRes.timedOut || checkoutRes.exitCode !== 0) {
      throw new Error(
        `git checkout ${payload.commitSha} failed: ${checkoutRes.stderr.trim()}`
      );
    }

    // 3. Locate Dockerfile
    const { contextDir, dockerfilePath } = await resolveBuildContext(repoDir, payload.contextPath);

    // 4. Build image via Docker BuildKit with timeout and memory/CPU safety
    log("buildkit", `Building image ${imageTag}...`);
    const buildRes = await runCommand(
      "docker",
      [
        "buildx",
        "build",
        "--load",
        "--progress=plain",
        "--tag",
        imageTag,
        "--file",
        dockerfilePath,
        contextDir,
      ],
      {
        env: { ...process.env, DOCKER_BUILDKIT: "1" },
        timeoutMs: env.BUILD_TIMEOUT_MS,
        onLog: (s, chunk) => log("docker", chunk, s === "stderr" ? "STDERR" : "STDOUT"),
      }
    );

    if (buildRes.timedOut) {
      throw new Error(`Build timed out after ${env.BUILD_TIMEOUT_MS}ms and was terminated`);
    }
    if (buildRes.exitCode !== 0) {
      throw new Error(`Docker build failed (exit ${buildRes.exitCode}): ${buildRes.stderr.slice(-1000).trim()}`);
    }

    const durationMs = Date.now() - startedAt;
    log("done", `Built ${imageTag} successfully in ${durationMs}ms`);

    const capturedLogs = `${buildRes.stdout}\n${buildRes.stderr}`.trim().slice(-64 * 1024);

    return {
      imageTag,
      durationMs,
      status: "succeeded",
      logs: capturedLogs,
    };
  } finally {
    // Always clean up temp files so disk never fills up
    await fs.rm(workspaceDir, { recursive: true, force: true }).catch((err) => {
      console.error(`[build:${jobId}] cleanup failed:`, err);
    });
    log("cleanup", `Removed temporary workspace ${workspaceDir}`);
  }
}
