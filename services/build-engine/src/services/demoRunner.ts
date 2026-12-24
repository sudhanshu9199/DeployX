import { prisma } from "../config/db.js";
import { emitDeploymentStatus } from "./logHub.js";

/**
 * Opt-in demo runner (ENABLE_DEMO_WORKER=true ONLY).
 * Free managed PaaS tiers (Render) do not provide a Docker daemon, so this streams
 * deterministic, clearly-labeled sequence-ordered logs to Neon Postgres & Socket.IO
 * so the 24/7 public control-plane demo completes cleanly instead of staying QUEUED.
 */
export function runDemoDeploymentPipeline(params: {
  deploymentId: string;
  projectId: string;
  projectName: string;
  repoFullName: string;
  commitSha: string;
  branch: string;
  isRollback?: boolean;
  existingImageTag?: string | null;
}): void {
  const {
    deploymentId,
    projectId,
    projectName,
    repoFullName,
    commitSha,
    branch,
    isRollback,
    existingImageTag,
  } = params;
  const shortSha = commitSha.slice(0, 7);
  const imageTag =
    existingImageTag ??
    `deployx/${repoFullName.toLowerCase().replace(/[^a-z0-9/_-]/g, "-")}:${shortSha}`;

  const steps: Array<{
    delayMs: number;
    status?: "PREPARING" | "STARTING" | "HEALTHY";
    stream: "SYSTEM" | "STDOUT";
    message: string;
  }> = isRollback
    ? [
        { delayMs: 400, status: "STARTING", stream: "SYSTEM", message: `[demo-mode] Cloud free tier has no Docker daemon; simulating rollback to ${imageTag}` },
        { delayMs: 900, stream: "STDOUT", message: `[rollback] Verified existing image artifact ${imageTag}` },
        { delayMs: 900, stream: "STDOUT", message: `[runtime] Launching container on deployx-apps (non-root, read-only, cap-drop=ALL)` },
        { delayMs: 1000, stream: "STDOUT", message: `[health] GET /health -> 200 OK` },
        { delayMs: 600, status: "HEALTHY", stream: "SYSTEM", message: `[demo-mode] Rollback healthy! Active deployment switched to ${shortSha} (real Docker engine verified locally in WSL2).` },
      ]
    : [
        { delayMs: 500, status: "PREPARING", stream: "SYSTEM", message: `[demo-mode] Free cloud tier has no Docker daemon; simulating pipeline (full BuildKit + Traefik engine verified locally in WSL2).` },
        { delayMs: 800, stream: "STDOUT", message: `[clone] Cloning https://github.com/${repoFullName}.git (--no-checkout --filter=blob:none)` },
        { delayMs: 700, stream: "STDOUT", message: `[checkout] Detached HEAD at exact commit ${commitSha}` },
        { delayMs: 900, stream: "STDOUT", message: `[buildkit] Building multi-stage node:22-alpine image ${imageTag}...` },
        { delayMs: 800, stream: "STDOUT", message: `[buildkit] Layer cache hit (runner) — exported image artifact` },
        { delayMs: 600, status: "STARTING", stream: "SYSTEM", message: `[runtime] Starting hardened container on isolated deployx-apps network` },
        { delayMs: 800, stream: "STDOUT", message: `[traefik] Registered Host(\`${projectName}.localhost\`) with /health check` },
        { delayMs: 900, stream: "STDOUT", message: `[health] GET /health -> 200 OK` },
        { delayMs: 500, status: "HEALTHY", stream: "SYSTEM", message: `[demo-mode] Deployment marked HEALTHY for ${branch} @ ${shortSha}.` },
      ];

  void (async () => {
    let seq = 0;
    try {
      for (const step of steps) {
        await new Promise((r) => setTimeout(r, step.delayMs));
        if (step.status) {
          await prisma.deployment.update({
            where: { id: deploymentId },
            data: {
              status: step.status,
              ...(step.status === "PREPARING" ? { startedAt: new Date() } : {}),
              ...(step.status === "STARTING" ? { imageTag } : {}),
              ...(step.status === "HEALTHY" ? { imageTag, finishedAt: new Date() } : {}),
            },
          });
          emitDeploymentStatus(deploymentId, step.status);

          if (step.status === "HEALTHY") {
            await prisma.$transaction(async (tx) => {
              const proj = await tx.project.findUnique({
                where: { id: projectId },
                select: { activeDeploymentId: true },
              });
              await tx.project.update({
                where: { id: projectId },
                data: { activeDeploymentId: deploymentId },
              });
              if (proj?.activeDeploymentId && proj.activeDeploymentId !== deploymentId) {
                await tx.deployment.update({
                  where: { id: proj.activeDeploymentId },
                  data: { status: "STOPPED", finishedAt: new Date() },
                });
              }
            });
          }
        }
        seq += 1;
        await prisma.buildLog.create({
          data: { deploymentId, seq, stream: step.stream, message: step.message },
        });
      }
    } catch (err) {
      console.error("[demo-runner] error:", err);
      await prisma.deployment
        .update({
          where: { id: deploymentId },
          data: {
            status: "FAILED",
            errorMessage: err instanceof Error ? err.message : "Demo runner failed",
            finishedAt: new Date(),
          },
        })
        .catch(() => {});
    }
  })();
}
