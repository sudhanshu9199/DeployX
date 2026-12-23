import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../middleware/errorHandler.js";

const createDeploymentSchema = z.object({
  projectId: z.string().min(1),
  commitSha: z.string().regex(/^[0-9a-f]{40}$/i, "Expected a 40-character commit SHA"),
  branch: z.string().min(1).default("main"),
  imageTag: z.string().min(1).optional(),
});

export const deploymentRouter = Router();

deploymentRouter.get("/", async (req, res, next) => {
  try {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    const deployments = await prisma.deployment.findMany({
      where: projectId ? { projectId } : undefined,
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    res.status(200).json({ data: deployments });
  } catch (err) {
    next(err);
  }
});

deploymentRouter.get("/:id", async (req, res, next) => {
  try {
    const deployment = await prisma.deployment.findUnique({
      where: { id: req.params.id },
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

deploymentRouter.post("/", async (req, res, next) => {
  try {
    const parsed = createDeploymentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid deployment request payload", 400, "INVALID_PAYLOAD");
    }

    const project = await prisma.project.findUnique({
      where: { id: parsed.data.projectId },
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
