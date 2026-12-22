import { spawn } from "node:child_process";

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface RunCommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxLogBytes?: number;
  onLog?: (stream: "stdout" | "stderr", chunk: string) => void;
}

/**
 * Safely executes a command using `spawn` with `shell: false` (prevents command injection).
 * Enforces a hard timeout, caps captured logs to protect RAM, and streams output lines.
 */
export function runCommand(
  command: string,
  args: string[],
  options: RunCommandOptions
): Promise<CommandResult> {
  const { cwd, env, timeoutMs, maxLogBytes = 256 * 1024, onLog } = options;
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const isPosix = process.platform !== "win32";
    const child = spawn(command, args, {
      cwd,
      env: env ?? process.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      // Own process group on POSIX so timeouts kill child + subprocesses together
      detached: isPosix,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const killTree = (signal: NodeJS.Signals) => {
      if (isPosix && child.pid) {
        try {
          process.kill(-child.pid, signal);
          return;
        } catch {
          // Process group may already have exited
        }
      }
      child.kill(signal);
    };

    const append = (current: string, chunk: string) => {
      const next = current + chunk;
      return next.length > maxLogBytes ? next.slice(next.length - maxLogBytes) : next;
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree("SIGTERM");
      // Force kill if child ignores SIGTERM after 2 seconds
      setTimeout(() => killTree("SIGKILL"), 2000).unref();
    }, timeoutMs);

    child.stdout.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8");
      stdout = append(stdout, text);
      onLog?.("stdout", text);
    });

    child.stderr.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8");
      stderr = append(stderr, text);
      onLog?.("stderr", text);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code ?? -1,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}
