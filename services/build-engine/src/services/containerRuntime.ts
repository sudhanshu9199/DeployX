import { prisma } from "../config/db.js";
import { runCommand } from "./processRunner.js";

export const RUNTIME_NETWORK = "deployx-apps";

export interface StartContainerOptions {
  deploymentId: string;
  projectId: string;
  imageTag: string;
  hostPort: number;
  containerPort?: number;
  /** Optional subdomain for Traefik v3 routing (e.g. "myapp" -> myapp.localhost). */
  subdomain?: string;
  /** Domain suffix for routing (defaults to "localhost" for local dev). */
  baseDomain?: string;
  cpus?: string;
  memory?: string;
  pidsLimit?: number;
  envVars?: Record<string, string>;
}

const SUBDOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALLOWED_BASE_DOMAINS = new Set(
  (process.env.ALLOWED_BASE_DOMAINS ?? "localhost")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
);

export function buildTraefikLabels(
  routerName: string,
  subdomain: string,
  containerPort: number,
  baseDomain = "localhost",
  healthPath: string | null = "/health"
): string[] {
  const normalized = subdomain.toLowerCase().trim();
  const normalizedDomain = baseDomain.toLowerCase().trim();
  if (!SUBDOMAIN_REGEX.test(normalized)) {
    throw new Error(`Rejected invalid subdomain: ${subdomain}`);
  }
  // DX-004-R3: Validate baseDomain against an explicit allowlist before rule interpolation
  if (!ALLOWED_BASE_DOMAINS.has(normalizedDomain)) {
    throw new Error(`Rejected disallowed baseDomain: ${baseDomain}`);
  }
  const serviceKey = routerName.replace(/[^a-zA-Z0-9_-]/g, "");
  const labels = [
    "--label",
    "traefik.enable=true",
    "--label",
    `traefik.docker.network=${RUNTIME_NETWORK}`,
    "--label",
    `traefik.http.routers.${serviceKey}.rule=Host(\`${normalized}.${normalizedDomain}\`)`,
    "--label",
    `traefik.http.routers.${serviceKey}.entrypoints=websecure`,
    "--label",
    `traefik.http.routers.${serviceKey}.tls=true`,
    "--label",
    `traefik.http.services.${serviceKey}.loadbalancer.server.port=${containerPort}`,
  ];

  // DX-004-R2: Configurable HTTP health-check path (pass null to use TCP fallback)
  if (healthPath) {
    if (!healthPath.startsWith("/")) {
      throw new Error(`Health check path must start with '/': ${healthPath}`);
    }
    labels.push(
      "--label",
      `traefik.http.services.${serviceKey}.loadbalancer.healthcheck.path=${healthPath}`,
      "--label",
      `traefik.http.services.${serviceKey}.loadbalancer.healthcheck.interval=5s`,
      "--label",
      `traefik.http.services.${serviceKey}.loadbalancer.healthcheck.timeout=2s`
    );
  }

  return labels;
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

  // DX-004.3 & DX-004.5: Dynamic Traefik v3 routing + health-aware load balancing
  if (opts.subdomain) {
    args.push(
      ...buildTraefikLabels(
        `dx-${opts.projectId}`,
        opts.subdomain,
        containerPort,
        opts.baseDomain
      )
    );
  }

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
 * DX-005.1-R3: Verifies a Docker image still exists locally before allowing rollback.
 */
export async function verifyImageExists(imageTag: string): Promise<boolean> {
  const res = await runCommand("docker", ["image", "inspect", imageTag], {
    timeoutMs: 10_000,
  });
  return res.exitCode === 0;
}

/**
 * Atomically promotes a healthy deployment inside a PostgreSQL transaction.
 * Protected by composite FK: Project(id, activeDeploymentId) -> Deployment(projectId, id).
 * Returns `previousContainerId` so the orchestrator can stop it after cutover.
 */
export async function promoteHealthyDeployment(
  projectId: string,
  newDeploymentId: string,
  containerId: string,
  hostPort: number
): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: {
        activeDeploymentId: true,
        activeDeployment: { select: { containerId: true } },
      },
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
      return project.activeDeployment?.containerId ?? null;
    }

    return null;
  });
}

/**
 * DX-003-R4: End-to-end deployment lifecycle orchestrator:
 * start new container -> health check -> atomic promotion -> stop old container.
 * On failure: marks deployment FAILED, removes the failed new container, leaves old container untouched.
 */
export async function deployImage(opts: StartContainerOptions): Promise<ContainerStartResult> {
  let started: ContainerStartResult | null = null;

  await prisma.deployment.update({
    where: { id: opts.deploymentId },
    data: { status: "STARTING", startedAt: new Date() },
  });

  try {
    started = await startAppContainer(opts);
    const healthy = await waitForContainerHealth(started.hostPort);

    if (!healthy) {
      throw new Error(`Container ${started.containerName} failed health check on port ${started.hostPort}`);
    }

    const previousContainerId = await promoteHealthyDeployment(
      opts.projectId,
      opts.deploymentId,
      started.containerId,
      started.hostPort
    );

    if (previousContainerId && previousContainerId !== started.containerId) {
      await stopAndRemoveContainer(previousContainerId);
    }

    return started;
  } catch (err) {
    if (started?.containerId) {
      await stopAndRemoveContainer(started.containerId).catch(() => {});
    }
    await prisma.deployment.update({
      where: { id: opts.deploymentId },
      data: {
        status: "FAILED",
        errorMessage: err instanceof Error ? err.message : "Deployment failed",
        finishedAt: new Date(),
      },
    });
    throw err;
  }
}
