import { Worker } from "bullmq";
import { env } from "./config/env.js";
import { createRedisConnection } from "./config/redis.js";
import { BUILD_QUEUE_NAME } from "./services/buildQueue.js";
import { executeBuild } from "./services/dockerBuilder.js";
import type { BuildJobPayload, BuildJobResult } from "./types/build.js";

const connection = createRedisConnection("worker");

const worker = new Worker<BuildJobPayload, BuildJobResult>(
  BUILD_QUEUE_NAME,
  async (job) => {
    const jobId = job.id ?? job.data.deliveryId;
    console.log(
      `[worker] Processing job ${jobId} | repo=${job.data.repository} branch=${job.data.branch} sha=${job.data.commitSha.slice(0, 7)}`
    );

    return executeBuild(jobId, job.data);
  },
  {
    connection,
    // Strict concurrency=1 for 8 GB host RAM safety (Sprint 2 requirement)
    concurrency: env.BUILD_CONCURRENCY,
  }
);

worker.on("ready", () => {
  console.log(
    `[worker] DeployX Build Worker ready | queue=${BUILD_QUEUE_NAME} concurrency=${env.BUILD_CONCURRENCY} timeoutMs=${env.BUILD_TIMEOUT_MS}`
  );
});

worker.on("completed", (job, result) => {
  console.log(`[worker] Completed job ${job.id} -> ${result.imageTag} (${result.durationMs}ms)`);
});

worker.on("failed", (job, err) => {
  console.error(`[worker] Failed job ${job?.id}:`, err.message);
});

async function shutdown(signal: string) {
  console.log(`[worker] Received ${signal}, closing worker gracefully...`);
  await worker.close();
  await connection.quit();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
