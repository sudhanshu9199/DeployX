export type DeploymentStatus =
  | "QUEUED"
  | "PREPARING"
  | "STARTING"
  | "HEALTHY"
  | "FAILED"
  | "STOPPED";

export interface DeploymentStateMeta {
  label: string;
  description: string;
  className: string;
  dotClassName: string;
  category: "transitional" | "active" | "historical" | "error";
}

/**
 * DX-005.1-R4: Clear distinction between current availability and historical success.
 * - HEALTHY: currently serving traffic
 * - STOPPED: previously deployed, no longer serving traffic
 * - FAILED: deployment did not successfully become healthy
 * - QUEUED / PREPARING / STARTING: transitional states
 */
export const DEPLOYMENT_STATE_META: Record<DeploymentStatus, DeploymentStateMeta> = {
  QUEUED: {
    label: "Queued",
    description: "Waiting in BullMQ build queue",
    className: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
    dotClassName: "bg-zinc-400",
    category: "transitional",
  },
  PREPARING: {
    label: "Preparing",
    description: "Cloning commit SHA & building image",
    className: "border-blue-500/30 bg-blue-500/10 text-blue-300",
    dotClassName: "bg-blue-400 animate-pulse",
    category: "transitional",
  },
  STARTING: {
    label: "Starting",
    description: "Booting container & running health checks",
    className: "border-indigo-500/30 bg-indigo-500/10 text-indigo-300",
    dotClassName: "bg-indigo-400 animate-pulse",
    category: "transitional",
  },
  HEALTHY: {
    label: "Healthy",
    description: "Currently serving live traffic",
    className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClassName: "bg-emerald-400",
    category: "active",
  },
  STOPPED: {
    label: "Stopped",
    description: "Previously deployed, no longer serving traffic",
    className: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    dotClassName: "bg-amber-400",
    category: "historical",
  },
  FAILED: {
    label: "Failed",
    description: "Did not successfully become healthy",
    className: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    dotClassName: "bg-rose-400",
    category: "error",
  },
};
