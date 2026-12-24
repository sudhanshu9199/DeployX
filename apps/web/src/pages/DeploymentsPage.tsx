import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { History, RotateCcw, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch, type ApiDeployment } from "@/lib/api";
import { DEPLOYMENT_STATE_META } from "@/types/deployment";

export function DeploymentsPage() {
  const [deployments, setDeployments] = useState<ApiDeployment[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    apiFetch<{ data: ApiDeployment[] }>("/api/deployments")
      .then((r) => setDeployments(r.data))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load deployments"));
  };

  useEffect(load, []);

  const handleRollback = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/deployments/${id}/rollback`, { method: "POST" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Deployments</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Immutable deployment history, live Socket.IO logs, and image-verified rollbacks.
        </p>
      </div>

      {error && <p className="text-xs text-rose-400">{error}</p>}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-muted-foreground" />
            Deployment History
          </CardTitle>
          <CardDescription>Click any deployment to watch its live sequence-ordered logs.</CardDescription>
        </CardHeader>
        <CardContent>
          {deployments.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No deployments yet. Connect a project and click Deploy to start.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/50 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Commit</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {deployments.map((dep) => {
                    const meta = DEPLOYMENT_STATE_META[dep.status];
                    const canRollback =
                      (dep.status === "HEALTHY" || dep.status === "STOPPED") && Boolean(dep.imageTag);
                    return (
                      <tr key={dep.id} className="border-b border-border/60 last:border-0">
                        <td className="px-4 py-3 font-mono text-xs">
                          <Link to={`/deployments/${dep.id}`} className="text-blue-300 hover:underline">
                            {dep.branch} @ {dep.commitSha.slice(0, 7)}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <Badge className={meta.className}>
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
                            {meta.label}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {new Date(dep.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link to={`/deployments/${dep.id}`}>
                              <Button size="sm" variant="ghost">
                                <Terminal className="h-3.5 w-3.5" />
                                Logs
                              </Button>
                            </Link>
                            {canRollback && (
                              <Button size="sm" variant="secondary" onClick={() => handleRollback(dep.id)}>
                                <RotateCcw className="h-3.5 w-3.5" />
                                Rollback
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
