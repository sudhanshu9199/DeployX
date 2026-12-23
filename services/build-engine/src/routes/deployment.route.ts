import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../middleware/errorHandler.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/requireAuth.js";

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
