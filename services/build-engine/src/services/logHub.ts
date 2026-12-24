import type { Server as HttpServer } from "node:http";
import type { LogStream } from "@prisma/client";
import { Server as SocketIOServer } from "socket.io";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { parseCookieValue, SESSION_COOKIE_NAME, verifySessionToken } from "./sessionAuth.js";

let ioInstance: SocketIOServer | null = null;

/**
 * DX-005.5 & DX-005.1-R2: Sequence-safe Socket.IO log streaming.
 * Order strictly enforced on subscribe:
 * 1. Authenticate handshake cookie
 * 2. Verify project ownership in PostgreSQL
 * 3. Join deployment room FIRST (eliminates missing-log race window)
 * 4. Query historical logs WHERE seq > lastSeq ORDER BY seq ASC
 * 5. Emit replay payload (client deduplicates overlap by `seq`)
 */
export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()),
      credentials: true,
    },
  });

  // 1. Authenticate Socket.IO handshake via HTTP-only session cookie
  io.use((socket, next) => {
    const cookieHeader = socket.handshake.headers.cookie;
    const token = parseCookieValue(cookieHeader, SESSION_COOKIE_NAME);
    const session = verifySessionToken(token);
    if (!session) {
      next(new Error("UNAUTHORIZED"));
      return;
    }
    socket.data.userId = session.userId;
    next();
  });

  io.on("connection", (socket) => {
    socket.on(
      "subscribe:deployment",
      async (payload: { deploymentId?: string; lastSeq?: number }) => {
        try {
          const deploymentId = payload?.deploymentId;
          const lastSeq =
            typeof payload?.lastSeq === "number" && Number.isFinite(payload.lastSeq)
              ? Math.max(0, Math.floor(payload.lastSeq))
              : 0;

          if (!deploymentId) {
            socket.emit("logs:error", { code: "INVALID_DEPLOYMENT_ID" });
            return;
          }

          // 2. Enforce project ownership before exposing logs
          const deployment = await prisma.deployment.findFirst({
            where: { id: deploymentId, project: { userId: socket.data.userId as string } },
            select: { id: true, status: true },
          });

          if (!deployment) {
            socket.emit("logs:error", { code: "NOT_FOUND_OR_FORBIDDEN" });
            return;
          }

          const room = `deployment:${deploymentId}`;
          // 3. Join room FIRST so no logs emitted during replay query are missed
          await socket.join(room);

          // 4. Fetch & send historical logs strictly after lastSeq
          const missedLogs = await prisma.buildLog.findMany({
            where: { deploymentId, seq: { gt: lastSeq } },
            orderBy: { seq: "asc" },
            take: 1000,
          });

          socket.emit("logs:replay", {
            deploymentId,
            status: deployment.status,
            logs: missedLogs,
          });

          // 5. Cross-process tail: worker runs in a separate process and writes to PostgreSQL.
          // Poll only while this socket is subscribed to this deployment (cleans up on disconnect/unsubscribe).
          let cursorSeq = missedLogs.length > 0 ? missedLogs[missedLogs.length - 1].seq : lastSeq;
          let lastStatus = deployment.status;

          const existing = socket.data.pollTimer as ReturnType<typeof setInterval> | undefined;
          if (existing) clearInterval(existing);

          const timer = setInterval(async () => {
            try {
              const [newLogs, current] = await Promise.all([
                prisma.buildLog.findMany({
                  where: { deploymentId, seq: { gt: cursorSeq } },
                  orderBy: { seq: "asc" },
                  take: 200,
                }),
                prisma.deployment.findUnique({
                  where: { id: deploymentId },
                  select: { status: true },
                }),
              ]);

              for (const row of newLogs) {
                cursorSeq = row.seq;
                socket.emit("log:line", row);
              }

              if (current && current.status !== lastStatus) {
                lastStatus = current.status;
                socket.emit("deployment:status", { deploymentId, status: current.status });
              }
            } catch {
              // Transient read error; next tick retries cleanly
            }
          }, 1000);

          socket.data.pollTimer = timer;
        } catch (err) {
          console.error("[socket] subscribe error:", err);
          socket.emit("logs:error", { code: "INTERNAL_ERROR" });
        }
      }
    );

    const stopPolling = () => {
      const timer = socket.data.pollTimer as ReturnType<typeof setInterval> | undefined;
      if (timer) {
        clearInterval(timer);
        socket.data.pollTimer = undefined;
      }
    };

    socket.on("unsubscribe:deployment", (deploymentId: string) => {
      stopPolling();
      if (deploymentId) {
        void socket.leave(`deployment:${deploymentId}`);
      }
    });

    socket.on("disconnect", stopPolling);
  });

  ioInstance = io;
  return io;
}

export async function emitAndPersistLog(
  deploymentId: string,
  seq: number,
  stream: LogStream,
  message: string
): Promise<void> {
  const row = await prisma.buildLog.create({
    data: { deploymentId, seq, stream, message },
  });

  ioInstance?.to(`deployment:${deploymentId}`).emit("log:line", row);
}

export function emitDeploymentStatus(deploymentId: string, status: string): void {
  ioInstance?.to(`deployment:${deploymentId}`).emit("deployment:status", {
    deploymentId,
    status,
  });
}
