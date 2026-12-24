import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { io, type Socket } from "socket.io-client";
import { ArrowLeft, RotateCcw, Terminal, Wifi, WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { API_BASE_URL, apiFetch, type ApiBuildLog, type ApiDeployment } from "@/lib/api";
import { DEPLOYMENT_STATE_META } from "@/types/deployment";

const STREAM_COLORS: Record<ApiBuildLog["stream"], string> = {
  STDOUT: "text-zinc-200",
  STDERR: "text-rose-300",
  SYSTEM: "text-blue-300",
};

export function DeploymentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [deployment, setDeployment] = useState<ApiDeployment | null>(null);
  const [logs, setLogs] = useState<ApiBuildLog[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const lastSeqRef = useRef(0);
  const bottomRef = useRef<HTMLDivElement>(null);

  const appendLogs = (incoming: ApiBuildLog[]) => {
    if (incoming.length === 0) return;
    setLogs((prev) => {
      // Pure deduplication inside React state updater (StrictMode-safe — DX-005.1-R2)
      const seen = new Set(prev.map((l) => l.seq));
      const additions = incoming.filter((l) => !seen.has(l.seq));
      if (additions.length === 0) return prev;
      for (const item of additions) {
        if (item.seq > lastSeqRef.current) lastSeqRef.current = item.seq;
      }
      return [...prev, ...additions].sort((a, b) => a.seq - b.seq);
    });
  };

  useEffect(() => {
    if (!id) return;
    lastSeqRef.current = 0;
    setLogs([]);

    apiFetch<{ data: ApiDeployment }>(`/api/deployments/${id}`)
      .then((res) => {
        setDeployment(res.data);
        if (res.data.buildLogs) appendLogs(res.data.buildLogs);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Failed to load deployment"));

    const socket: Socket = io(API_BASE_URL || undefined, {
      withCredentials: true,
      transports: ["websocket", "polling"],
    });

    socket.on("connect", () => {
      setConnected(true);
      // DX-005.1-R2: Send lastSeq on every connect/reconnect; server joins room FIRST, then replays seq > lastSeq
      socket.emit("subscribe:deployment", { deploymentId: id, lastSeq: lastSeqRef.current });
    });

    socket.on("disconnect", () => setConnected(false));

    socket.on("logs:replay", (payload: { status: ApiDeployment["status"]; logs: ApiBuildLog[] }) => {
      setDeployment((prev) => (prev ? { ...prev, status: payload.status } : prev));
      appendLogs(payload.logs);
    });

    socket.on("log:line", (line: ApiBuildLog) => appendLogs([line]));

    socket.on("deployment:status", (payload: { status: ApiDeployment["status"] }) => {
      setDeployment((prev) => (prev ? { ...prev, status: payload.status } : prev));
    });

    return () => {
      socket.emit("unsubscribe:deployment", id);
      socket.disconnect();
    };
  }, [id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs.length]);

  const handleRollback = async () => {
    if (!deployment) return;
    setRollingBack(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: ApiDeployment }>(`/api/deployments/${deployment.id}/rollback`, {
        method: "POST",
      });
      setDeployment(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setRollingBack(false);
    }
  };

  if (error && !deployment) {
    return (
      <div className="space-y-4">
        <Link to="/deployments" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to Deployments
        </Link>
        <p className="text-sm text-rose-400">{error}</p>
      </div>
    );
  }

  const meta = deployment ? DEPLOYMENT_STATE_META[deployment.status] : null;
  const canRollback =
    deployment && (deployment.status === "HEALTHY" || deployment.status === "STOPPED") && Boolean(deployment.imageTag);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link to="/deployments" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Deployments
          </Link>
          <div className="flex items-center gap-2.5">
            <h2 className="font-mono text-lg font-semibold">
              {deployment ? deployment.commitSha.slice(0, 7) : "Loading..."}
            </h2>
            {meta && (
              <Badge className={meta.className}>
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
                {meta.label}
              </Badge>
            )}
          </div>
          {deployment?.imageTag && (
            <p className="font-mono text-xs text-muted-foreground">{deployment.imageTag}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Badge className={connected ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-amber-500/30 bg-amber-500/10 text-amber-300"}>
            {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {connected ? "Live" : "Reconnecting..."}
          </Badge>
          {canRollback && (
            <Button variant="secondary" size="sm" onClick={handleRollback} disabled={rollingBack}>
              <RotateCcw className="h-3.5 w-3.5" />
              {rollingBack ? "Rolling back..." : "Rollback"}
            </Button>
          )}
        </div>
      </div>

      {error && <p className="text-xs text-rose-400">{error}</p>}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Terminal className="h-4 w-4 text-muted-foreground" />
            Live Build &amp; Runtime Logs
          </CardTitle>
          <CardDescription>
            Sequence-ordered stream (`seq &gt; lastSeq` backfill on reconnect with client deduplication).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-[420px] overflow-y-auto rounded-lg border border-border bg-black/80 p-4 font-mono text-xs leading-relaxed">
            {logs.length === 0 ? (
              <p className="text-zinc-500">Waiting for log output...</p>
            ) : (
              logs.map((line) => (
                <div key={line.seq} className="flex gap-3">
                  <span className="w-8 shrink-0 select-none text-right text-zinc-600">{line.seq}</span>
                  <span className={STREAM_COLORS[line.stream]}>{line.message}</span>
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
