export interface BuildJobPayload {
  repository: string;
  cloneUrl: string;
  branch: string;
  commitSha: string;
  deliveryId: string;
  receivedAt: string;
  /** Optional relative subdirectory inside the repo containing the Dockerfile (defaults to ".") */
  contextPath?: string;
  /** Optional database linkage when triggered from the DeployX Control Plane */
  deploymentId?: string;
  projectId?: string;
  projectName?: string;
}

export interface BuildJobResult {
  imageTag: string;
  durationMs: number;
  status: "succeeded" | "skipped";
  logs: string;
}
