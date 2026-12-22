export interface BuildJobPayload {
  repository: string;
  cloneUrl: string;
  branch: string;
  commitSha: string;
  deliveryId: string;
  receivedAt: string;
  /** Optional relative subdirectory inside the repo containing the Dockerfile (defaults to ".") */
  contextPath?: string;
}

export interface BuildJobResult {
  imageTag: string;
  durationMs: number;
  status: "succeeded" | "skipped";
  logs: string;
}
