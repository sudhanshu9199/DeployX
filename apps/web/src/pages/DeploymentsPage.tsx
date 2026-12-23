import { History, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DEPLOYMENT_STATE_META } from "@/types/deployment";

const SAMPLE_ENTRY = {
  id: "preview-da77ee7",
  repo: "sudhanshu9199/DeployX",
  branch: "main",
  sha: "da77ee7",
  status: "STOPPED" as const,
  url: "https://myapp.localhost",
};

export function DeploymentsPage() {
  const meta = DEPLOYMENT_STATE_META[SAMPLE_ENTRY.status];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Deployments</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Immutable deployment history, live Socket.IO build logs, and one-click image rollbacks.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-muted-foreground" />
            Deployment History (Placeholder)
          </CardTitle>
          <CardDescription>
            Will connect to `GET /api/deployments`, sequence-safe Socket.IO streaming (DX-005.5), and verified rollback API (DX-005.6).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Repository</th>
                  <th className="px-4 py-3 font-medium">Branch / SHA</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Logs</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-3 font-medium">{SAMPLE_ENTRY.repo}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {SAMPLE_ENTRY.branch} @ {SAMPLE_ENTRY.sha}
                  </td>
                  <td className="px-4 py-3">
                    <Badge className={meta.className}>
                      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
                      {meta.label}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Terminal className="h-3.5 w-3.5" />
                      Socket.IO pending DX-005.5
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
