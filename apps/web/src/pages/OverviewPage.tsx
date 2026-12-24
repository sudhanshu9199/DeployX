import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FolderGit2, GitCommitHorizontal, Rocket, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch, type ApiDeployment, type ApiProject } from "@/lib/api";
import { DEPLOYMENT_STATE_META, type DeploymentStatus } from "@/types/deployment";

const ALL_STATES: DeploymentStatus[] = [
  "QUEUED",
  "PREPARING",
  "STARTING",
  "HEALTHY",
  "STOPPED",
  "FAILED",
];

export function OverviewPage() {
  const [projects, setProjects] = useState<ApiProject[]>([]);
  const [deployments, setDeployments] = useState<ApiDeployment[]>([]);

  useEffect(() => {
    void apiFetch<{ data: ApiProject[] }>("/api/projects").then((r) => setProjects(r.data)).catch(() => {});
    void apiFetch<{ data: ApiDeployment[] }>("/api/deployments").then((r) => setDeployments(r.data)).catch(() => {});
  }, []);

  const healthyCount = projects.filter((p) => p.activeDeployment?.status === "HEALTHY").length;
  const failedCount = deployments.filter((d) => d.status === "FAILED").length;

  const stats = [
    { label: "Connected Projects", value: String(projects.length), note: "Owned by your account", icon: FolderGit2 },
    { label: "Healthy Live Apps", value: String(healthyCount), note: "Serving behind Traefik", icon: Rocket },
    { label: "Total Deployments", value: String(deployments.length), note: "Immutable audit history", icon: GitCommitHorizontal },
    { label: "Failed Deployments", value: String(failedCount), note: "Review logs to diagnose", icon: ShieldAlert },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
          Overview
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Live status of your connected repositories and managed Docker deployments.
        </p>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(({ label, value, note, icon: Icon }) => (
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

      {deployments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Deployments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {deployments.slice(0, 5).map((dep) => {
              const meta = DEPLOYMENT_STATE_META[dep.status];
              return (
                <Link
                  key={dep.id}
                  to={`/deployments/${dep.id}`}
                  className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-sm transition-colors hover:bg-accent"
                >
                  <span className="font-mono text-xs">{dep.branch} @ {dep.commitSha.slice(0, 7)}</span>
                  <Badge className={meta.className}>
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
                    {meta.label}
                  </Badge>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Deployment Lifecycle States</CardTitle>
          <CardDescription>
            Clear distinction between live availability (Healthy), historical deployments (Stopped), and failures.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ALL_STATES.map((state) => {
            const meta = DEPLOYMENT_STATE_META[state];
            return (
              <div key={state} className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-3">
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
