import { prisma } from "../config/db.js";
import { runCommand } from "./processRunner.js";

export const RUNTIME_NETWORK = "deployx-apps";

export interface StartContainerOptions {
  deploymentId: string;
  projectId: string;
  imageTag: string;
  hostPort: number;
  containerPort?: number;
  cpus?: string;
  memory?: string;
  pidsLimit?: number;
  envVars?: Record<string, string>;
}

export interface ContainerStartResult {
  containerId: string;
  containerName: string;
  hostPort: number;
}

/**
 * Ensures the isolated application runtime network exists.
 * Separate from build infrastructure so user containers never share the build network.
 */
export async function ensureRuntimeNetwork(): Promise<void> {
  const check = await runCommand("docker", ["network", "inspect", RUNTIME_NETWORK], {
    timeoutMs: 10_000,
  });

  if (check.exitCode === 0) {
    return;
  }

  const create = await runCommand(
    "docker",
    ["network", "create", "--driver", "bridge", RUNTIME_NETWORK],
    { timeoutMs: 10_000 }
  );

  if (create.exitCode !== 0 && !create.stderr.includes("already exists")) {
    throw new Error(`Failed to create runtime network ${RUNTIME_NETWORK}: ${create.stderr.trim()}`);
  }
}

/**
 * Builds hardened `docker run` arguments.
 * - Never mounts /var/run/docker.sock
 * - Applies CPU, RAM, PID limits, read-only rootfs, cap-drop ALL, no-new-privileges
 * - Actually enables Docker json-file log rotation (max-size=10m, max-file=3)
 */
export function buildHardenedRunArgs(opts: StartContainerOptions): {
  containerName: string;
  args: string[];
} {
  const containerPort = opts.containerPort ?? 3000;
  const cpus = opts.cpus ?? "0.5";
  const memory = opts.memory ?? "128m";
  const pidsLimit = opts.pidsLimit ?? 64;
  const safeId = opts.deploymentId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-12);
  const containerName = `dx-app-${safeId}`;

  const args: string[] = [
    "run",
    "-d",
    "--name",
    containerName,
    "--network",
    RUNTIME_NETWORK,
    "-p",
    `127.0.0.1:${opts.hostPort}:${containerPort}`,
    "--cpus",
    cpus,
    "--memory",
    memory,
    "--memory-swap",
    memory,
    "--pids-limit",
    String(pidsLimit),
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--log-driver",
    "json-file",
    "--log-opt",
    "max-size=10m",
    "--log-opt",
    "max-file=3",
    "--restart",
    "unless-stopped",
    "--label",
    `deployx.projectId=${opts.projectId}`,
    "--label",
    `deployx.deploymentId=${opts.deploymentId}`,
  ];

  // Inject decrypted secrets strictly at runtime (never log args after this loop!)
  if (opts.envVars) {
    for (const [key, value] of Object.entries(opts.envVars)) {
      args.push("-e", `${key}=${value}`);
    }
  }

  args.push(opts.imageTag);
  return { containerName, args };
}

export async function startAppContainer(
  opts: StartContainerOptions
): Promise<ContainerStartResult> {
  await ensureRuntimeNetwork();
  const { containerName, args } = buildHardenedRunArgs(opts);

  const res = await runCommand("docker", args, { timeoutMs: 30_000 });
  if (res.timedOut || res.exitCode !== 0) {
    throw new Error(
      `Failed to start container ${containerName}: ${res.stderr.trim() || "timed out"}`
    );
  }

  return {
    containerId: res.stdout.trim(),
    containerName,
    hostPort: opts.hostPort,
  };
}

export async function waitForContainerHealth(
  hostPort: number,
  healthPath = "/health",
  timeoutMs = 30_000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${hostPort}${healthPath}`;

  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const reqTimer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(reqTimer);
      if (res.ok) {
        return true;
      }
    } catch {
      // Container may still be booting — retry shortly
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  return false;
}

export async function stopAndRemoveContainer(containerId: string): Promise<void> {
  await runCommand("docker", ["rm", "-f", containerId], { timeoutMs: 15_000 });
}

/**
 * Atomically promotes a healthy deployment inside a PostgreSQL transaction.
 * Protected by composite FK: Project(id, activeDeploymentId) -> Deployment(projectId, id).
 */
export async function promoteHealthyDeployment(
  projectId: string,
  newDeploymentId: string,
  containerId: string,
  hostPort: number
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { activeDeploymentId: true },
    });

    await tx.deployment.update({
      where: { id: newDeploymentId },
      data: {
        status: "HEALTHY",
        containerId,
        hostPort,
        finishedAt: new Date(),
      },
    });

    await tx.project.update({
      where: { id: projectId },
      data: { activeDeploymentId: newDeploymentId },
    });

    if (project.activeDeploymentId && project.activeDeploymentId !== newDeploymentId) {
      await tx.deployment.update({
        where: { id: project.activeDeploymentId },
        data: { status: "STOPPED", finishedAt: new Date() },
      });
    }
  });
}
