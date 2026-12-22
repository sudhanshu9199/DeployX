import { Redis } from "ioredis";
import { env } from "../config/env.js";

/**
 * Shared Redis connection factory for BullMQ.
 * `maxRetriesPerRequest: null` is required by BullMQ workers.
 */
export function createRedisConnection(label: string): Redis {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy(times) {
      // Exponential backoff capped at 5s so the process doesn't spin if Redis is down
      return Math.min(times * 500, 5000);
    },
  });

  client.on("error", (err) => {
    console.error(`[redis:${label}] connection error:`, err.message);
  });

  return client;
}
