import { FolderGit2, GitCommitHorizontal, Rocket, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DEPLOYMENT_STATE_META, type DeploymentStatus } from "@/types/deployment";

const STATS = [
  { label: "Connected Projects", value: "0", note: "Wiring in DX-005.4", icon: FolderGit2 },
  { label: "Healthy Live Apps", value: "0", note: "Serving behind Traefik", icon: Rocket },
  { label: "Recent Commits Built", value: "1", note: "da77ee7 verified via BuildKit", icon: GitCommitHorizontal },
  { label: "Failed Deployments", value: "0", note: "Zero active incidents", icon: ShieldAlert },
];

const ALL_STATES: DeploymentStatus[] = [
  "QUEUED",
  "PREPARING",
  "STARTING",
  "HEALTHY",
  "STOPPED",
  "FAILED",
];

export function OverviewPage() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
          Welcome to DeployX
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Self-hosted deployment control plane. Engine sprints 1–4 are complete; dashboard API wiring begins in DX-005.4.
        </p>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {STATS.map(({ label, value, note, icon: Icon }) => (
          <Card key={label}>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">{label}</CardTitle>
              <Icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tracking-tight">{value}</div>
              <p className="mt-1 text-xs text-muted-foreground">{note}</p>
            </CardContent>
          </Card>
        ))}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Deployment Lifecycle States (DX-005.1-R4)</CardTitle>
          <CardDescription>
            Clear separation between live availability (Healthy), historical deployments (Stopped), and failures.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ALL_STATES.map((state) => {
            const meta = DEPLOYMENT_STATE_META[state];
            return (
              <div
                key={state}
                className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-3"
              >
                <Badge className={`w-fit ${meta.className}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
                  {meta.label}
                </Badge>
                <p className="text-xs text-muted-foreground">{meta.description}</p>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
