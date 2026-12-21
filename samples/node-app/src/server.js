import http from "node:http";
import os from "node:os";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0"; // Bind to all interfaces so Docker port-mapping works

const server = http.createServer((req, res) => {
  // Health check endpoint used by Docker HEALTHCHECK and load balancers
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "ok",
        uptimeSeconds: Math.floor(process.uptime()),
      })
    );
    return;
  }

  // Root endpoint returning container identity to prove isolation
  if (req.url === "/" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        service: "deployx-sample-node-app",
        message: "Hello from inside a Docker container!",
        containerHostname: os.hostname(),
        nodeVersion: process.version,
        timestamp: new Date().toISOString(),
      })
    );
    return;
  }

  // Controlled crash endpoint (disabled unless ENABLE_CRASH_TEST=true) for DX-001.9
  if (
    req.url === "/crash" &&
    req.method === "POST" &&
    process.env.ENABLE_CRASH_TEST === "true"
  ) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "crashing intentionally for recovery test" }));
    setTimeout(() => process.exit(1), 50);
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not Found" }));
});

server.listen(PORT, HOST, () => {
  console.log(`[deployx-sample] listening on http://${HOST}:${PORT}`);
});

// Graceful shutdown when Docker sends SIGTERM (e.g., `docker stop`)
function shutdown(signal) {
  console.log(`[deployx-sample] received ${signal}, shutting down gracefully...`);
  server.close(() => {
    console.log("[deployx-sample] HTTP server closed.");
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
