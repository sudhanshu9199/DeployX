import { Queue } from "bullmq";

const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const url = new URL(redisUrl);

const queue = new Queue("deployx-builds", {
  connection: {
    host: url.hostname,
    port: Number(url.port) || 6379,
    maxRetriesPerRequest: null,
  },
});

const base = {
  repository: "sudhanshu9199/DeployX",
  cloneUrl: "https://github.com/sudhanshu9199/DeployX.git",
  branch: "main",
  commitSha: "da77ee78d49dbbdccce814927214f02a832da33d",
  contextPath: "samples/node-app",
  receivedAt: new Date().toISOString(),
};

const stamp = Date.now();
const id1 = `sample-build-a-${stamp}`;
const id2 = `sample-build-b-${stamp}`;

// Enqueue TWO simultaneous jobs to prove concurrency=1 serialization without corruption
await Promise.all([
  queue.add("build-image", { ...base, deliveryId: id1 }, { jobId: id1 }),
  queue.add("build-image", { ...base, deliveryId: id2 }, { jobId: id2 }),
]);

console.log(`Enqueued 2 simultaneous builds: ${id1}, ${id2}`);
await queue.close();
