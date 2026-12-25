import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/requireAuth.js";
import { enqueueBuildJob } from "../services/buildQueue.js";
import { stopAndRemoveContainer } from "../services/containerRuntime.js";
import { runDemoDeploymentPipeline } from "../services/demoRunner.js";

const REPO_FULL_NAME_REGEX = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const ACTIVE_TRANSITIONAL_STATUSES = ["QUEUED", "PREPARING", "STARTING"] as const;

const createProjectSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9][a-z0-9-]*$/i, "Use letters, numbers, and hyphens only"),
  // Pen-test fix: prevent SSRF / path traversal when calling GitHub REST API
  repoFullName: z
    .string()
    .regex(REPO_FULL_NAME_REGEX, "Expected owner/repo format")
    .max(120),
  cloneUrl: z
    .string()
    .url()
    .refine((u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === "https:" && parsed.hostname === "github.com";
      } catch {
        return false;
      }
    }, "Only https://github.com repository URLs are allowed"),
  defaultBranch: z.string().min(1).default("main"),
  contextPath: z.string().min(1).default("."),
});

const triggerDeploySchema = z.object({
  commitSha: z
    .string()
    .regex(/^[0-9a-f]{40}$/i, "Expected a 40-character commit SHA")
    .optional(),
  branch: z.string().min(1).optional(),
});

async function resolveLatestCommitSha(repoFullName: string, branch: string): Promise<string> {
  const res = await fetch(
    `https://api.github.com/repos/${repoFullName}/commits/${encodeURIComponent(branch)}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "DeployX-Control-Plane",
      },
    }
  );
  if (!res.ok) {
    throw new AppError(
      `Could not resolve latest commit for ${repoFullName}@${branch}. Verify the repo is public or provide a commit SHA.`,
      400,
      "COMMIT_RESOLUTION_FAILED"
    );
  }
  const data = (await res.json()) as { sha?: string };
  if (!data.sha || !/^[0-9a-f]{40}$/i.test(data.sha)) {
    throw new AppError("GitHub returned an invalid commit SHA", 502, "COMMIT_RESOLUTION_FAILED");
  }
  return data.sha;
}

export const projectRouter = Router();
projectRouter.use(requireAuth);

projectRouter.get("/", async (req: AuthenticatedRequest, res, next) => {
  try {
    const projects = await prisma.project.findMany({
      where: { userId: req.userId },
      orderBy: { updatedAt: "desc" },
      include: {
        activeDeployment: {
          select: {
            id: true,
            commitSha: true,
            branch: true,
            status: true,
            imageTag: true,
            createdAt: true,
          },
        },
        _count: { select: { deployments: true } },
      },
    });

    res.status(200).json({ data: projects });
  } catch (err) {
    next(err);
  }
});

projectRouter.post("/", async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid project payload", 400, "INVALID_PAYLOAD");
    }

    const project = await prisma.project.create({
      data: {
        userId: req.userId!,
        name: parsed.data.name.toLowerCase(),
        repoFullName: parsed.data.repoFullName,
        cloneUrl: parsed.data.cloneUrl,
        defaultBranch: parsed.data.defaultBranch,
        contextPath: parsed.data.contextPath,
      },
    });

    res.status(201).json({ data: project });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      next(new AppError("A project with this name already exists", 409, "PROJECT_EXISTS"));
      return;
    }
    next(err);
  }
});

projectRouter.get("/:id", async (req: AuthenticatedRequest, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: String(req.params.id), userId: req.userId },
      include: {
        activeDeployment: true,
        deployments: {
          orderBy: { createdAt: "desc" },
          take: 30,
        },
      },
    });

    if (!project) {
      throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
    }

    res.status(200).json({ data: project });
  } catch (err) {
    next(err);
  }
});

projectRouter.delete("/:id", async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = String(req.params.id);
    const project = await prisma.project.findFirst({
      where: { id: projectId, userId: req.userId },
      select: {
        id: true,
        activeDeployment: { select: { containerId: true } },
      },
    });

    if (!project) {
      throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
    }

    // Best-effort container cleanup when running on local Docker engine
    if (env.ENABLE_DEMO_WORKER !== "true" && project.activeDeployment?.containerId) {
      await stopAndRemoveContainer(project.activeDeployment.containerId).catch(() => {});
    }

    // Clear composite FK activeDeploymentId first so RESTRICT doesn't block cascade delete
    await prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: project.id },
        data: { activeDeploymentId: null },
      });
      await tx.project.delete({
        where: { id: project.id },
      });
    });

    res.status(200).json({ status: "deleted", id: project.id });
  } catch (err) {
    next(err);
  }
});

projectRouter.post("/:id/deploy", async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = triggerDeploySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid deploy payload", 400, "INVALID_PAYLOAD");
    }

    const project = await prisma.project.findFirst({
      where: { id: String(req.params.id), userId: req.userId },
    });

    if (!project) {
      throw new AppError("Project not found", 404, "PROJECT_NOT_FOUND");
    }

    const branch = parsed.data.branch ?? project.defaultBranch;

    // Pen-test fix: block concurrent/repeated deploys for the same project (409 DEPLOYMENT_IN_PROGRESS)
    const inFlight = await prisma.deployment.findFirst({
      where: {
        projectId: project.id,
        status: { in: [...ACTIVE_TRANSITIONAL_STATUSES] },
      },
      select: { id: true, status: true },
    });
    if (inFlight) {
      throw new AppError(
        `A deployment is already in progress (${inFlight.status}). Wait for it to finish before deploying again.`,
        409,
        "DEPLOYMENT_IN_PROGRESS"
      );
    }

    const commitSha =
      parsed.data.commitSha ?? (await resolveLatestCommitSha(project.repoFullName, branch));

    let deployment;
    try {
      deployment = await prisma.deployment.create({
        data: {
          projectId: project.id,
          commitSha,
          branch,
          status: "QUEUED",
        },
      });
    } catch (err) {
      // DX-008.2 (PT-08): Database partial unique index guarantees one in-flight deployment per project
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new AppError(
          "A deployment is already in progress for this project. Wait for it to finish before deploying again.",
          409,
          "DEPLOYMENT_IN_PROGRESS"
        );
      }
      throw err;
    }

    if (env.ENABLE_DEMO_WORKER === "true") {
      runDemoDeploymentPipeline({
        deploymentId: deployment.id,
        projectId: project.id,
        projectName: project.name,
        repoFullName: project.repoFullName,
        commitSha,
        branch,
      });
    } else {
      await enqueueBuildJob({
        repository: project.repoFullName,
        cloneUrl: project.cloneUrl,
        branch,
        commitSha,
        deliveryId: `manual-${deployment.id}`,
        contextPath: project.contextPath,
        deploymentId: deployment.id,
        projectId: project.id,
        projectName: project.name,
        receivedAt: new Date().toISOString(),
      });
    }

    res.status(202).json({ data: deployment });
  } catch (err) {
    next(err);
  }
});
