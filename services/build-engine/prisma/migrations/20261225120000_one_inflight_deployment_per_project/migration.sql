-- DX-008.2 (PT-08): Enforce at most one in-flight deployment per project at the database level.
CREATE UNIQUE INDEX IF NOT EXISTS "one_inflight_deployment_per_project"
ON "Deployment" ("projectId")
WHERE "status" IN ('QUEUED', 'PREPARING', 'STARTING');
