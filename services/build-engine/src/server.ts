import { createApp } from "./app.js";
import { disconnectDb } from "./config/db.js";
import { env } from "./config/env.js";
import { closeBuildQueue } from "./services/buildQueue.js";
import { initSocketServer } from "./services/logHub.js";

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(
    `[api] DeployX Build Engine API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`
  );
});

initSocketServer(server);

function shutdown(signal: string) {
  console.log(`[api] Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await closeBuildQueue();
    await disconnectDb();
    console.log("[api] HTTP server, queue, and database connections closed.");
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
