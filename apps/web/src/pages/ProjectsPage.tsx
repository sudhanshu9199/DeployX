import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ExternalLink, FolderGit2, Plus, Rocket, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch, type ApiDeployment, type ApiProject } from "@/lib/api";
import { DEPLOYMENT_STATE_META } from "@/types/deployment";

export function ProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ApiProject[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("deployx-demo");
  const [repoFullName, setRepoFullName] = useState("sudhanshu9199/DeployX");
  const [cloneUrl, setCloneUrl] = useState("https://github.com/sudhanshu9199/DeployX.git");
  const [contextPath, setContextPath] = useState("samples/node-app");
  const [commitSha, setCommitSha] = useState("da77ee78d49dbbdccce814927214f02a832da33d");
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    apiFetch<{ data: ApiProject[] }>("/api/projects")
      .then((r) => setProjects(r.data))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load projects"));
  };

  useEffect(load, []);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({ name, repoFullName, cloneUrl, contextPath }),
      });
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    }
  };

  const handleDeploy = async (projectId: string) => {
    setError(null);
    try {
      const res = await apiFetch<{ data: ApiDeployment }>(`/api/projects/${projectId}/deploy`, {
        method: "POST",
        body: JSON.stringify({ commitSha }),
      });
      navigate(`/deployments/${res.data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger deployment");
    }
  };

  const handleDelete = async (project: ApiProject) => {
    if (!window.confirm(`Delete "${project.name}" and all its deployment history?`)) {
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/projects/${project.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete project");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Projects</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Connected GitHub repositories, active commit SHAs, and live subdomain URLs.
          </p>
        </div>
        <Button onClick={() => setShowForm((v) => !v)}>
          <Plus className="h-4 w-4" />
          Connect Repository
        </Button>
      </div>

      {error && <p className="text-xs text-rose-400">{error}</p>}

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>Connect a GitHub Repository</CardTitle>
            <CardDescription>Only https:// repository URLs are accepted.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-2">
              <input placeholder="Project name (subdomain)" value={name} onChange={(e) => setName(e.target.value)} required className="rounded-md border border-border bg-muted px-3 py-2 text-sm" />
              <input placeholder="owner/repo" value={repoFullName} onChange={(e) => setRepoFullName(e.target.value)} required className="rounded-md border border-border bg-muted px-3 py-2 text-sm" />
              <input placeholder="https://github.com/..." value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} required className="rounded-md border border-border bg-muted px-3 py-2 text-sm sm:col-span-2" />
              <input placeholder="Dockerfile context (e.g. . or samples/node-app)" value={contextPath} onChange={(e) => setContextPath(e.target.value)} required className="rounded-md border border-border bg-muted px-3 py-2 text-sm" />
              <input placeholder="Commit SHA (40 hex chars)" value={commitSha} onChange={(e) => setCommitSha(e.target.value)} className="rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs" />
              <div className="sm:col-span-2 flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
                <Button type="submit">Save Project</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {projects.length === 0 ? (
        <Card className="border-dashed">
          <CardHeader className="items-center py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-muted">
              <FolderGit2 className="h-5 w-5 text-muted-foreground" />
            </div>
            <CardTitle className="text-base">No projects connected yet</CardTitle>
            <CardDescription>Click &ldquo;Connect Repository&rdquo; to register your first app.</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((p) => {
            const meta = p.activeDeployment ? DEPLOYMENT_STATE_META[p.activeDeployment.status] : null;
            return (
              <Card key={p.id}>
                <CardHeader className="flex-row items-start justify-between space-y-0">
                  <div>
                    <CardTitle className="text-base">{p.name}</CardTitle>
                    <CardDescription className="font-mono">{p.repoFullName}</CardDescription>
                  </div>
                  {meta && (
                    <Badge className={meta.className}>
                      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
                      {meta.label}
                    </Badge>
                  )}
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-2">
                  {window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1" ? (
                    <a
                      href={`https://${p.name}.localhost`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-blue-300 hover:underline"
                    >
                      https://{p.name}.localhost
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <a
                      href={`https://github.com/${p.repoFullName}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-blue-300 hover:underline"
                      title="Runtime subdomains (*.localhost) serve from local WSL2 Traefik"
                    >
                      {p.repoFullName}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => handleDeploy(p.id)}>
                      <Rocket className="h-3.5 w-3.5" />
                      Deploy
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => handleDelete(p)}
                      title={`Delete ${p.name}`}
                      aria-label={`Delete ${p.name}`}
                      className="h-8 w-8 text-muted-foreground hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
