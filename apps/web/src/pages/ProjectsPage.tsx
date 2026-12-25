import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ExternalLink, FolderGit2, Plus, Rocket, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch, type ApiDeployment, type ApiProject } from "@/lib/api";
import { DEPLOYMENT_STATE_META } from "@/types/deployment";

function parseGitHubRepoUrl(raw: string): { repoFullName: string; cloneUrl: string; suggestedName: string } | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.hostname !== "github.com") return null;
    const parts = u.pathname.replace(/\.git$/i, "").split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const [owner, repo] = parts;
    const suggestedName = repo.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    return {
      repoFullName: `${owner}/${repo}`,
      cloneUrl: `https://github.com/${owner}/${repo}.git`,
      suggestedName: suggestedName || "my-app",
    };
  } catch {
    return null;
  }
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ApiProject[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [name, setName] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [contextPath, setContextPath] = useState(".");
  const [deployingId, setDeployingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    apiFetch<{ data: ApiProject[] }>("/api/projects")
      .then((r) => setProjects(r.data))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load projects"));
  };

  useEffect(load, []);

  const handleRepoUrlChange = (value: string) => {
    setRepoUrl(value);
    const parsed = parseGitHubRepoUrl(value);
    if (parsed && !name) {
      setName(parsed.suggestedName);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = parseGitHubRepoUrl(repoUrl);
    if (!parsed) {
      setError("Paste a valid public GitHub URL like https://github.com/owner/repo");
      return;
    }

    try {
      await apiFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          name: (name || parsed.suggestedName).trim().toLowerCase(),
          repoFullName: parsed.repoFullName,
          cloneUrl: parsed.cloneUrl,
          defaultBranch: defaultBranch.trim() || "main",
          contextPath: contextPath.trim() || ".",
        }),
      });
      setRepoUrl("");
      setName("");
      setDefaultBranch("main");
      setContextPath(".");
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    }
  };

  const handleDeploy = async (projectId: string) => {
    setError(null);
    setDeployingId(projectId);
    try {
      // Backend automatically resolves the exact latest commit SHA from GitHub
      const res = await apiFetch<{ data: ApiDeployment }>(`/api/projects/${projectId}/deploy`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      navigate(`/deployments/${res.data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger deployment");
    } finally {
      setDeployingId(null);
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
            Paste any public GitHub repository URL — DeployX resolves the latest commit automatically.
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
            <CardDescription>
              Just paste the GitHub repo URL from your browser address bar. Project name and commit SHA are detected automatically.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="repoUrl">
                  GitHub Repository URL
                </label>
                <input
                  id="repoUrl"
                  placeholder="https://github.com/username/my-repo"
                  value={repoUrl}
                  onChange={(e) => handleRepoUrlChange(e.target.value)}
                  required
                  className="w-full rounded-md border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="projectName">
                  Project Name (Subdomain)
                </label>
                <input
                  id="projectName"
                  placeholder="auto-filled from repo name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full rounded-md border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="branch">
                  Branch
                </label>
                <input
                  id="branch"
                  placeholder="main"
                  value={defaultBranch}
                  onChange={(e) => setDefaultBranch(e.target.value)}
                  className="w-full rounded-md border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="contextPath">
                  Dockerfile Folder (optional — leave as <code>.</code> if Dockerfile is at root)
                </label>
                <input
                  id="contextPath"
                  placeholder=". (or e.g. apps/api)"
                  value={contextPath}
                  onChange={(e) => setContextPath(e.target.value)}
                  className="w-full rounded-md border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
              </div>

              <div className="flex justify-end gap-2 sm:col-span-2">
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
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
                    <div className="flex flex-col gap-0.5">
                      <a
                        href={`https://github.com/${p.repoFullName}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-blue-300 hover:underline"
                        title="Open GitHub repository (public demo has no Docker runtime)"
                      >
                        {p.repoFullName}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <span className="text-[11px] text-amber-300/80">
                        Demo mode — no live container URL on free tier
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleDeploy(p.id)}
                      disabled={
                        deployingId === p.id ||
                        (p.activeDeployment !== null &&
                          ["QUEUED", "PREPARING", "STARTING"].includes(p.activeDeployment.status))
                      }
                    >
                      <Rocket className="h-3.5 w-3.5" />
                      {deployingId === p.id ? "Deploying..." : "Deploy"}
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
