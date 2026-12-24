import { Worker } from "bullmq";
import { disconnectDb, prisma } from "./config/db.js";
import { env } from "./config/env.js";
import { createRedisConnection } from "./config/redis.js";
import { BUILD_QUEUE_NAME } from "./services/buildQueue.js";
import { deployImage } from "./services/containerRuntime.js";
import { executeBuild } from "./services/dockerBuilder.js";
import type { BuildJobPayload, BuildJobResult } from "./types/build.js";

const connection = createRedisConnection("worker");

function createLogPersister(deploymentId: string | undefined) {
  let seq = 0;
  let chain = Promise.resolve();

  const push = (stream: "STDOUT" | "STDERR" | "SYSTEM", message: string) => {
    if (!deploymentId) return;
    const nextSeq = ++seq;
    // Serialize writes so deterministic (deploymentId, seq) never races
    chain = chain
      .then(() =>
        prisma.buildLog.create({
          data: { deploymentId, seq: nextSeq, stream, message: message.slice(0, 2000) },
        })
      )
      .then(() => undefined)
      .catch((err) => {
        console.error(`[worker] failed to persist log seq=${nextSeq}:`, err);
      });
  };

  return { push, flush: () => chain };
}

const worker = new Worker<BuildJobPayload, BuildJobResult>(
  BUILD_QUEUE_NAME,
  async (job) => {
    const jobId = job.id ?? job.data.deliveryId;
    const { deploymentId, projectId, projectName } = job.data;
    const logger = createLogPersister(deploymentId);

    console.log(
      `[worker] Processing job ${jobId} | repo=${job.data.repository} branch=${job.data.branch} sha=${job.data.commitSha.slice(0, 7)}`
    );

    try {
      if (deploymentId) {
        await prisma.deployment.update({
          where: { id: deploymentId },
          data: { status: "PREPARING", startedAt: new Date() },
        });
      }

      logger.push("SYSTEM", `Starting build for ${job.data.repository}@${job.data.commitSha.slice(0, 7)}`);
      const result = await executeBuild(jobId, job.data, logger.push);

      if (deploymentId && projectId) {
        await prisma.deployment.update({
          where: { id: deploymentId },
          data: { imageTag: result.imageTag, status: "STARTING" },
        });

        // Deterministic loopback port derived from deploymentId avoids clashes without a DB allocator
        const hostPort = 3200 + (parseInt(deploymentId.slice(-4), 36) % 500);
        logger.push("SYSTEM", `Starting container on deployx-apps (subdomain=${projectName ?? "app"}.localhost, port=${hostPort})...`);

        await deployImage({
          deploymentId,
          projectId,
          imageTag: result.imageTag,
          hostPort,
          subdomain: projectName,
        });

        logger.push("SYSTEM", `Deployment healthy and live at https://${projectName ?? "app"}.localhost`);
      }

      await logger.flush();
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Build/deployment failed";
      logger.push("STDERR", `ERROR: ${msg}`);
      await logger.flush();
      if (deploymentId) {
        await prisma.deployment
          .update({
            where: { id: deploymentId },
            data: { status: "FAILED", errorMessage: msg, finishedAt: new Date() },
          })
          .catch(() => {});
      }
      throw err;
    }
  },
  {
    connection,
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
  await disconnectDb();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
