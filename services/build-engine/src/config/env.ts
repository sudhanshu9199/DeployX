import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  REDIS_URL: z.string().url().default("redis://127.0.0.1:6379"),
  GITHUB_WEBHOOK_SECRET: z.string().min(1).optional(),
  BUILD_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  BUILD_TIMEOUT_MS: z.coerce.number().int().min(5000).max(900000).default(300000),
  BUILD_TEMP_DIR: z.string().min(1).default("/tmp/deployx-builds"),
  DATABASE_URL: z
    .string()
    .url()
    .default("postgresql://deployx:deployx_local_dev@127.0.0.1:5432/deployx?schema=public"),
  ENCRYPTION_MASTER_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, "ENCRYPTION_MASTER_KEY must be 64 hex characters (32 bytes)")
    .optional(),
  SESSION_SECRET: z.string().min(32).optional(),
  ALLOWED_ORIGINS: z
    .string()
    .default("http://localhost:5173,http://127.0.0.1:5173"),
  ENABLE_DEMO_LOGIN: z.enum(["true", "false"]).default("false"),
  ENABLE_DEMO_WORKER: z.enum(["true", "false"]).default("false"),
  // GitHub OAuth (DX-005.1-R1: cryptographic `state` verified on callback)
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_OAUTH_CALLBACK_URL: z.string().url().optional(),
  FRONTEND_URL: z.string().url().default("http://localhost:5173"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("[config] Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

// DX-003-R1: Never allow missing or all-zero default encryption keys outside isolated tests.
const key = parsed.data.ENCRYPTION_MASTER_KEY;
if (parsed.data.NODE_ENV !== "test" && (!key || /^0+$/.test(key))) {
  console.error(
    "[config] ENCRYPTION_MASTER_KEY must be set to a non-zero 64-char hex string outside test mode."
  );
  process.exit(1);
}

// DX-005.1-R1: Require explicit strong session signing secret outside test mode.
const sessionSecret = parsed.data.SESSION_SECRET;
if (parsed.data.NODE_ENV !== "test" && (!sessionSecret || sessionSecret.length < 32)) {
  console.error(
    "[config] SESSION_SECRET must be set to at least 32 characters outside test mode."
  );
  process.exit(1);
}

// DX-008.1 (PT-07): Require an explicit strong webhook secret outside test mode (no known fallback).
const webhookSecret = parsed.data.GITHUB_WEBHOOK_SECRET;
if (
  parsed.data.NODE_ENV !== "test" &&
  (!webhookSecret || webhookSecret.length < 32 || webhookSecret === "dev-secret-change-me")
) {
  console.error(
    "[config] GITHUB_WEBHOOK_SECRET must be set to at least 32 characters outside test mode."
  );
  process.exit(1);
}

export const env = {
  ...parsed.data,
  ENCRYPTION_MASTER_KEY: key ?? "0".repeat(64),
  SESSION_SECRET: sessionSecret ?? "test-only-session-secret-not-for-production-000",
  GITHUB_WEBHOOK_SECRET: webhookSecret ?? "dev-secret-change-me",
};
export type Env = typeof env;
