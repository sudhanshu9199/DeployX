import { Prisma } from "@prisma/client";
import { Router, type Request } from "express";
import { prisma } from "../config/db.js";
import { AppError } from "../middleware/errorHandler.js";
import { enqueueBuildJob } from "../services/buildQueue.js";
import {
  extractBranchName,
  githubPushPayloadSchema,
  isDeletedBranchEvent,
  verifyGitHubSignature,
} from "../services/githubWebhook.js";

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export const webhookRouter = Router();

webhookRouter.post("/github", async (req: RawBodyRequest, res, next) => {
  let webhookEventId: string | undefined;

  try {
    const signature = req.header("x-hub-signature-256");
    const event = req.header("x-github-event");
    const deliveryId = req.header("x-github-delivery");

    // 1. Verify HMAC SHA-256 signature against the exact raw request bytes
    if (!verifyGitHubSignature(req.rawBody, signature)) {
      throw new AppError("Invalid webhook signature", 401, "INVALID_SIGNATURE");
    }

    if (!event || !deliveryId) {
      throw new AppError(
        "Missing required X-GitHub-Event or X-GitHub-Delivery header",
        400,
        "MISSING_GITHUB_HEADERS"
      );
    }

    // DX-003-R2: Durable deduplication in PostgreSQL BEFORE enqueueing.
    // Unique constraint (provider, deliveryId) safely stops concurrent duplicate deliveries.
    const repositoryId =
      typeof req.body?.repository?.full_name === "string"
        ? req.body.repository.full_name
        : "unknown";

    try {
      const record = await prisma.webhookEvent.create({
        data: {
          provider: "github",
          deliveryId,
          repositoryId,
          eventType: event,
          status: "RECEIVED",
        },
        select: { id: true },
      });
      webhookEventId = record.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        res.status(200).json({
          status: "duplicate",
          message: "Webhook delivery already recorded",
          jobId: deliveryId,
          deliveryId,
        });
        return;
      }
      throw err;
    }

    // 2. Ignore non-push events (e.g., GitHub ping)
    if (event !== "push") {
      await prisma.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: "IGNORED", processedAt: new Date() },
      });
      res.status(200).json({
        status: "ignored",
        reason: `unsupported_event:${event}`,
        deliveryId,
      });
      return;
    }

    // 3. Validate push payload shape strictly with Zod
    const parsed = githubPushPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      await prisma.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: "FAILED", processedAt: new Date() },
      });
      throw new AppError("Invalid GitHub push payload", 400, "INVALID_PAYLOAD");
    }

    const payload = parsed.data;

    // 4. Ignore deleted branches (no commit left to build)
    if (isDeletedBranchEvent(payload)) {
      await prisma.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: "IGNORED", processedAt: new Date() },
      });
      res.status(200).json({
        status: "ignored",
        reason: "deleted_branch",
        deliveryId,
      });
      return;
    }

    const branch = extractBranchName(payload.ref);

    // 5. Queue asynchronously in Redis/BullMQ (idempotent on deliveryId)
    const { jobId, duplicate } = await enqueueBuildJob({
      repository: payload.repository.full_name,
      cloneUrl: payload.repository.clone_url,
      branch,
      commitSha: payload.after,
      deliveryId,
      receivedAt: new Date().toISOString(),
    });

    await prisma.webhookEvent.update({
      where: { id: webhookEventId },
      data: {
        status: duplicate ? "DUPLICATE" : "QUEUED",
        processedAt: new Date(),
      },
    });

    if (duplicate) {
      res.status(200).json({
        status: "duplicate",
        message: "Build already queued for this delivery",
        jobId,
        deliveryId,
      });
      return;
    }

    // 6. Return 202 Accepted immediately so GitHub webhook never times out
    res.status(202).json({
      status: "queued",
      jobId,
      deliveryId,
      repository: payload.repository.full_name,
      branch,
      commitSha: payload.after,
    });
  } catch (err) {
    if (webhookEventId && !(err instanceof AppError && err.code === "INVALID_PAYLOAD")) {
      await prisma.webhookEvent
        .update({
          where: { id: webhookEventId },
          data: { status: "FAILED", processedAt: new Date() },
        })
        .catch(() => {});
    }
    next(err);
  }
});
