import cookieParser from "cookie-parser";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { authRouter } from "./routes/auth.route.js";
import { deploymentRouter } from "./routes/deployment.route.js";
import { healthRouter } from "./routes/health.route.js";
import { projectRouter } from "./routes/project.route.js";
import { webhookRouter, type RawBodyRequest } from "./routes/webhook.route.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");

  // Allow cross-origin credentialed requests strictly from ALLOWED_ORIGINS (e.g., Vercel frontend -> Render API)
  const allowedOrigins = new Set(env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()));
  app.use((req, res, next) => {
    const origin = req.header("origin");
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-CSRF-Token");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(cookieParser());

  // Capture raw request bytes so HMAC SHA-256 webhook verification uses exact GitHub payload bytes
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  // Routes
  app.use("/health", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/webhooks", webhookRouter);
  app.use("/api/projects", projectRouter);
  app.use("/api/deployments", deploymentRouter);

  // 404 + Centralized Error Handler (must be registered last)
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
