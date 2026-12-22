import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "../config/env.js";
import type { BuildJobPayload, BuildJobResult } from "../types/build.js";

const MAX_LOG_CHARS = 32_000;

export class BuildExecutionError extends Error {
  public readonly logs: string;
  public readonly code: "INVALID_REPO_URL" | "INVALID_CONTEXT" | "MISSING_DOCKERFILE" | "BUILD_TIMEOUT" | "BUILD_FAILED";

  constructor(
    message: string,
    code: BuildExecutionError["code"],
    logs: string
  ) {
    super(message);
    this.name = "BuildExecutionError";
    this.code = code;
    this.logs = logs;
  }
}

export function sanitizeImageTag(repository: string, commitSha: string): string {
  const cleanRepo = repository.toLowerCase().replace(/[^a-z0-9/_-]/g, "-");
  const shortSha = commitSha.slice(0, 7).toLowerCase();
  return `deployx/${cleanRepo}:${shortSha}`;
}

function appendLog(current: string, chunk: string): string {
  const combined = current + chunk;
  if (combined.length <= MAX_LOG_CHARS) return combined;
  return "...[truncated earlier logs]\n" + combined.slice(-MAX_LOG_CHARS);
}

interface CommandResult {
  exitCode: number;
  output: string;
  timedOut: boolean;
}

/**
 * Runs a command safely without a shell (`shell: false`) to prevent command injection,
 * capturing combined stdout/stderr and enforcing a hard timeout.
 */
function runCommand(
  command: string,
  args: string[],
  options: {
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
    onOutput?: (chunk: string) => void;
  }
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      // Fallback hard kill if process ignores SIGTERM
      setTimeout(() => {
        if (!child.killed) {
          child.kill("SIGKILL");
        }
      }, 3000).unref();
    }, options.timeoutMs);

    const handleData = (buf: Buffer) => {
      const text = buf.toString("utf8");
      output = appendLog(output, text);
      options.onOutput?.(text);
    };

    child.stdout.on("data", handleData);
    child.stderr.on("data", handleData);

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        output,
        timedOut,
      });
    });
  });
}

function assertSafeGitHubCloneUrl(cloneUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(cloneUrl);
  } catch {
    throw new BuildExecutionError("Invalid clone URL", "INVALID_REPO_URL", "");
  }

  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
    throw new BuildExecutionError(
      `Blocked untrusted clone URL: only https://github.com repositories are allowed`,
      "INVALID_REPO_URL",
      ""
    );
  }
}

function resolveSafeContextDir(workDir: string, contextPath?: string): string {
  const rel = contextPath?.trim() || ".";
  const resolved = path.resolve(workDir, rel);
  const base = path.resolve(workDir);

  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new BuildExecutionError(
      `Invalid build context path: ${rel}`,
      "INVALID_CONTEXT",
      ""
    );
  }
  return resolved;
}

/**
 * Full isolated build pipeline:
 * 1. Validate GitHub HTTPS clone URL (prevents SSRF / file:// attacks)
 * 2. Create ephemeral temp directory
 * 3. Clone exact commit (`--no-checkout` + `git checkout <sha>`)
 * 4. Verify Dockerfile exists
 * 5. Build via BuildKit with timeout & log capture
 * 6. Always clean up temp directory in `finally`
 */
export async function runBuild(payload: BuildJobPayload): Promise<BuildJobResult> {
  const startedAt = Date.now();
  let logs = "";
  const log = (line: string) => {
    const formatted = `${line}\n`;
    logs = appendLog(logs, formatted);
  };

  assertSafeGitHubCloneUrl(payload.cloneUrl);

  const imageTag = sanitizeImageTag(payload.repository, payload.commitSha);
  const tempRoot = path.resolve(env.BUILD_TEMP_DIR || os.tmpdir());
  await fs.mkdir(tempRoot, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(tempRoot, "deployx-"));

  try {
    log(`[build] Cloning ${payload.repository} (${payload.commitSha}) into isolated workspace`);

    const cloneRes = await runCommand(
      "git",
      ["clone", "--no-checkout", "--filter=blob:none", payload.cloneUrl, workDir],
      {
        timeoutMs: env.BUILD_TIMEOUT_MS,
        onOutput: (chunk) => {
          logs = appendLog(logs, chunk);
        },
      }
    );

    if (cloneRes.timedOut) {
      throw new BuildExecutionError("Git clone timed out", "BUILD_TIMEOUT", logs);
    }
    if (cloneRes.exitCode !== 0) {
      throw new BuildExecutionError(`Git clone failed (exit ${cloneRes.exitCode})`, "BUILD_FAILED", logs);
    }

    const checkoutRes = await runCommand(
      "git",
      ["-C", workDir, "checkout", payload.commitSha],
      {
        timeoutMs: env.BUILD_TIMEOUT_MS,
        onOutput: (chunk) => {
          logs = appendLog(logs, chunk);
        },
      }
    );

    if (checkoutRes.timedOut) {
      throw new BuildExecutionError("Git checkout timed out", "BUILD_TIMEOUT", logs);
    }
    if (checkoutRes.exitCode !== 0) {
      throw new BuildExecutionError(
        `Git checkout failed for commit ${payload.commitSha}`,
        "BUILD_FAILED",
        logs
      );
    }

    const contextDir = resolveSafeContextDir(workDir, payload.contextPath);
    const dockerfilePath = path.join(contextDir, "Dockerfile");

    try {
      await fs.access(dockerfilePath);
    } catch {
      throw new BuildExecutionError(
        `No Dockerfile found at ${path.relative(workDir, dockerfilePath) || "Dockerfile"}`,
        "MISSING_DOCKERFILE",
        logs
      );
    }

    const remainingMs = Math.max(5000, env.BUILD_TIMEOUT_MS - (Date.now() - startedAt));
    log(`[build] Building image ${imageTag} with BuildKit (timeout ${remainingMs}ms)`);

    const buildRes = await runCommand(
      "docker",
      ["build", "--progress=plain", "-t", imageTag, contextDir],
      {
        timeoutMs: remainingMs,
        env: { DOCKER_BUILDKIT: "1" },
        onOutput: (chunk) => {
          logs = appendLog(logs, chunk);
        },
      }
    );

    if (buildRes.timedOut) {
      throw new BuildExecutionError(
        `Docker build timed out after ${env.BUILD_TIMEOUT_MS}ms`,
        "BUILD_TIMEOUT",
        logs
      );
    }
    if (buildRes.exitCode !== 0) {
      throw new BuildExecutionError(
        `Docker build failed (exit ${buildRes.exitCode})`,
        "BUILD_FAILED",
        logs
      );
    }

    const durationMs = Date.now() - startedAt;
    log(`[build] Succeeded: ${imageTag} in ${durationMs}ms`);

    return {
      imageTag,
      durationMs,
      status: "succeeded",
      logs,
    };
  } finally {
    // Always remove temporary cloned source files, even on failure or timeout
    await fs.rm(workDir, { recursive: true, force: true }).catch((err) => {
      console.error(`[build] Failed to clean temp dir ${workDir}:`, err.message);
    });
  }
}
