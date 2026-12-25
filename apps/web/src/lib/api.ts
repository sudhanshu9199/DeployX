export interface ApiUser {
  id: string;
  email: string;
  name: string;
}

export interface ApiDeployment {
  id: string;
  projectId: string;
  commitSha: string;
  branch: string;
  imageTag: string | null;
  status: "QUEUED" | "PREPARING" | "STARTING" | "HEALTHY" | "FAILED" | "STOPPED";
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
  buildLogs?: ApiBuildLog[];
}

export interface ApiBuildLog {
  id: string;
  deploymentId: string;
  seq: number;
  stream: "STDOUT" | "STDERR" | "SYSTEM";
  message: string;
  createdAt: string;
}

export interface ApiProject {
  id: string;
  name: string;
  repoFullName: string;
  cloneUrl: string;
  defaultBranch: string;
  contextPath: string;
  activeDeploymentId: string | null;
  activeDeployment: ApiDeployment | null;
  deployments?: ApiDeployment[];
  _count?: { deployments: number };
  updatedAt: string;
}

let currentCsrfToken: string | null = null;

// Use relative `/api/*` for REST calls so Vercel's rewrite keeps session cookies FIRST-PARTY
// (prevents Brave Shields / Safari ITP third-party cookie blocking).
// Keep VITE_API_URL for direct Socket.IO WebSocket connections.
export const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export function setCsrfToken(token: string | null) {
  currentCsrfToken = token;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  // DX-005.1-R1: Send session-bound CSRF token on every state-changing request
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && currentCsrfToken) {
    headers.set("X-CSRF-Token", currentCsrfToken);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  }

  return res.json() as Promise<T>;
}
