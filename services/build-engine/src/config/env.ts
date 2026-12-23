import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  REDIS_URL: z.string().url().default("redis://127.0.0.1:6379"),
  GITHUB_WEBHOOK_SECRET: z.string().min(1).default("dev-secret-change-me"),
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

export const env = {
  ...parsed.data,
  ENCRYPTION_MASTER_KEY: key ?? "0".repeat(64),
};
export type Env = typeof env;
