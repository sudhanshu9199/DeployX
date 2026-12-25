import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/requireAuth.js";
import { verifyImageExists } from "../services/containerRuntime.js";
import { runDemoDeploymentPipeline } from "../services/demoRunner.js";

const createDeploymentSchema = z.object({
  projectId: z.string().min(1),
  commitSha: z.string().regex(/^[0-9a-f]{40}$/i, "Expected a 40-character commit SHA"),
  branch: z.string().min(1).default("main"),
  imageTag: z.string().min(1).optional(),
});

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

deploymentRouter.post("/", async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = createDeploymentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid deployment request payload", 400, "INVALID_PAYLOAD");
    }

    const project = await prisma.project.findFirst({
      where: { id: parsed.data.projectId, userId: req.userId },
      select: { id: true },
    });

    if (!project) {
      throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
    }

    const deployment = await prisma.deployment.create({
      data: {
        projectId: parsed.data.projectId,
        commitSha: parsed.data.commitSha,
        branch: parsed.data.branch,
        imageTag: parsed.data.imageTag,
        status: "QUEUED",
      },
    });

    res.status(201).json({ data: deployment });
  } catch (err) {
    next(err);
  }
});

/**
 * DX-005.6 & DX-005.1-R3: Immutable rollback endpoint.
 * - Verifies ownership & rollback eligibility (HEALTHY/STOPPED with imageTag)
 * - Confirms Docker image still exists before rollback (409 if pruned)
 * - Creates a NEW Deployment record referencing the old image & commit SHA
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

    // Pen-test fix: block rollback while another deployment is already running for this project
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

    const exists =
      env.ENABLE_DEMO_WORKER === "true" ? true : await verifyImageExists(target.imageTag);
    if (!exists) {
      throw new AppError(
        `Docker image ${target.imageTag} is no longer available locally. Trigger a rebuild instead.`,
        409,
        "IMAGE_NOT_FOUND"
      );
    }

    const rollbackDeployment = await prisma.deployment.create({
      data: {
        projectId: target.projectId,
        commitSha: target.commitSha,
        branch: target.branch,
        imageTag: target.imageTag,
        status: "QUEUED",
      },
    });

    if (env.ENABLE_DEMO_WORKER === "true") {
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
    }

    res.status(201).json({
      data: rollbackDeployment,
      rolledBackFrom: target.id,
    });
  } catch (err) {
    next(err);
  }
});
