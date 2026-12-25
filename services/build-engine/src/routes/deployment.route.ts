import { Prisma } from "@prisma/client";
import { Router } from "express";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/requireAuth.js";
import { verifyImageExists } from "../services/containerRuntime.js";
import { runDemoDeploymentPipeline } from "../services/demoRunner.js";

export const deploymentRouter = Router();

// DX-003-R3: Require authentication and enforce project ownership on every deployment route.
deploymentRouter.use(requireAuth);

deploymentRouter.get("/", async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    const deployments = await prisma.deployment.findMany({
      where: {
        ...(projectId ? { projectId } : {}),
        project: { userId: req.userId },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    res.status(200).json({ data: deployments });
  } catch (err) {
    next(err);
  }
});

deploymentRouter.get("/:id", async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const deployment = await prisma.deployment.findFirst({
      where: {
        id,
        project: { userId: req.userId },
      },
      include: {
        buildLogs: {
          orderBy: { seq: "asc" },
          take: 500,
        },
      },
    });

    if (!deployment) {
      throw new AppError("Deployment not found", 404, "DEPLOYMENT_NOT_FOUND");
    }

    res.status(200).json({ data: deployment });
  } catch (err) {
    next(err);
  }
});

// DX-008.4 (PT-10A): Legacy orphaned POST /api/deployments removed.
// All new deployments must go through POST /api/projects/:id/deploy.

/**
 * DX-005.6 & DX-008.4 (PT-10B): Immutable rollback endpoint.
 * - Verifies ownership, rollback eligibility, and no in-flight deployment (DB partial unique index)
 * - In non-demo mode, returns explicit 501 until direct runtime rollback worker dispatch is wired
 */
deploymentRouter.post("/:id/rollback", async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const target = await prisma.deployment.findFirst({
      where: {
        id,
        project: { userId: req.userId },
      },
      select: {
        id: true,
        projectId: true,
        commitSha: true,
        branch: true,
        imageTag: true,
        status: true,
      },
    });

    if (!target) {
      throw new AppError("Deployment not found", 404, "DEPLOYMENT_NOT_FOUND");
    }

    const inFlight = await prisma.deployment.findFirst({
      where: {
        projectId: target.projectId,
        status: { in: ["QUEUED", "PREPARING", "STARTING"] },
      },
      select: { id: true, status: true },
    });
    if (inFlight) {
      throw new AppError(
        `A deployment is already in progress (${inFlight.status}). Wait for it to finish before rolling back.`,
        409,
        "DEPLOYMENT_IN_PROGRESS"
      );
    }

    if (target.status !== "HEALTHY" && target.status !== "STOPPED") {
      throw new AppError(
        "Only previously healthy or stopped deployments are eligible for rollback",
        409,
        "ROLLBACK_NOT_ELIGIBLE"
      );
    }

    if (!target.imageTag) {
      throw new AppError(
        "Deployment has no recorded Docker image tag for rollback",
        409,
        "IMAGE_TAG_MISSING"
      );
    }

    if (env.ENABLE_DEMO_WORKER !== "true") {
      const exists = await verifyImageExists(target.imageTag);
      if (!exists) {
        throw new AppError(
          `Docker image ${target.imageTag} is no longer available locally. Trigger a rebuild instead.`,
          409,
          "IMAGE_NOT_FOUND"
        );
      }
      // DX-008.4 (PT-10B): Do not leave an orphaned QUEUED deployment when rollback runner isn't wired
      throw new AppError(
        "Direct container rollback worker dispatch is not enabled on this server instance yet.",
        501,
        "ROLLBACK_RUNTIME_NOT_CONNECTED"
      );
    }

    let rollbackDeployment;
    try {
      rollbackDeployment = await prisma.deployment.create({
        data: {
          projectId: target.projectId,
          commitSha: target.commitSha,
          branch: target.branch,
          imageTag: target.imageTag,
          status: "QUEUED",
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new AppError(
          "A deployment is already in progress for this project. Wait for it to finish before rolling back.",
          409,
          "DEPLOYMENT_IN_PROGRESS"
        );
      }
      throw err;
    }

    const proj = await prisma.project.findUnique({
      where: { id: target.projectId },
      select: { name: true, repoFullName: true },
    });
    if (proj) {
      runDemoDeploymentPipeline({
        deploymentId: rollbackDeployment.id,
        projectId: target.projectId,
        projectName: proj.name,
        repoFullName: proj.repoFullName,
        commitSha: target.commitSha,
        branch: target.branch,
        isRollback: true,
        existingImageTag: target.imageTag,
      });
    }

    res.status(201).json({
      data: rollbackDeployment,
      rolledBackFrom: target.id,
    });
  } catch (err) {
    next(err);
  }
});
