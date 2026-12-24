import { Queue } from "bullmq";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import type { BuildJobPayload } from "../types/build.js";

export const BUILD_QUEUE_NAME = "deployx-builds";

let buildQueue: Queue<BuildJobPayload> | null = null;

function parseRedisConnectionOptions(redisUrl: string) {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port) || 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname && url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
    // Fail fast on API enqueue if Redis is unavailable instead of hanging webhooks
    connectTimeout: 2000,
    enableOfflineQueue: false,
  };
}

export function getBuildQueue(): Queue<BuildJobPayload> {
  if (!buildQueue) {
    buildQueue = new Queue<BuildJobPayload>(BUILD_QUEUE_NAME, {
      connection: parseRedisConnectionOptions(env.REDIS_URL),
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 200 },
      },
    });

    buildQueue.on("error", (err) => {
      console.error("[queue] Redis/BullMQ error:", err.message);
    });
  }

  return buildQueue;
}

export interface EnqueueResult {
  jobId: string;
  duplicate: boolean;
}

/**
 * Enqueues a build job idempotently using GitHub's `deliveryId` as the BullMQ `jobId`.
 * Returns `{ duplicate: true }` if a job with the same deliveryId already exists.
 */
export async function enqueueBuildJob(payload: BuildJobPayload): Promise<EnqueueResult> {
  const queue = getBuildQueue();

  try {
    const existing = await queue.getJob(payload.deliveryId);
    if (existing) {
      return { jobId: payload.deliveryId, duplicate: true };
    }

    const job = await queue.add("build-image", payload, {
      jobId: payload.deliveryId,
    });

    return {
      jobId: job.id ?? payload.deliveryId,
      duplicate: false,
    };
  } catch (err) {
    console.error("[queue] Failed to enqueue build job:", err);
    throw new AppError(
      "Build queue is temporarily unavailable. Please retry.",
      503,
      "QUEUE_UNAVAILABLE"
    );
  }
}

export async function closeBuildQueue(): Promise<void> {
  if (buildQueue) {
    await buildQueue.close();
    buildQueue = null;
  }
}
