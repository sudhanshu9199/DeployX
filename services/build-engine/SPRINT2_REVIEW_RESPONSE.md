# Sprint 2 (`DX-002`) Engineering Review Response

## Finding 1: Build Isolation, Resource Limits & Cancellation
- **Root Cause:** `docker buildx build --load` executes inside the Docker daemon's shared `default` BuildKit driver. Terminating the CLI client alone does not guarantee hard per-build CPU/RAM isolation or immediate cancellation of remote daemon build steps.
- **Immediate Improvement Applied:** Updated `src/services/processRunner.ts` to spawn builds inside their own POSIX process group (`detached: true`) and send `SIGTERM`/`SIGKILL` to the entire group (`process.kill(-child.pid, signal)`) on timeout, preventing orphaned subprocesses.
- **Production Upgrade Path (Sprint 3+):**
  - Replace the shared `default` driver with a dedicated **BuildKit container builder (`docker-container` driver)** with explicit `--memory` and `--cpus` cgroup limits (or ephemeral rootless `buildkitd` per build).
  - For hostile multi-tenant builds, isolate inside **gVisor** or **Firecracker microVMs**.

## Finding 2: Complete Acceptance-Test Matrix (9/9 Scenarios)

| # | Acceptance Criterion | Evidence |
| :--- | :--- | :--- |
| 1 | Valid GitHub push → job queued | Automated test (`HTTP 202 queued`) + live `send-test-webhook.mjs` |
| 2 | Invalid signature → `HTTP 401` | Automated test (`401`) + live `curl`/script |
| 3 | Duplicate delivery → no duplicate build | Automated test (`200 duplicate`) + live BullMQ `jobId` dedup |
| 4 | Deleted branch → no build | Automated test (`200 ignored`, enqueue not called) + live script |
| 5 | Redis unavailable → graceful error | Automated test (`503 QUEUE_UNAVAILABLE`, fail-fast) |
| 6 | Build succeeds → image generated | Live WSL2 proof: `deployx/sudhanshu9199/deployx:da77ee7` (`61.6MB`, cold `11.1s`, cached `4.76s`) |
| 7 | Build fails → useful logs | Live WSL2 proof: missing root `Dockerfile` logged cleanly + `UnrecoverableError` |
| 8 | Build timeout → worker terminates | Automated test: `runCommand` kills hanging process at `250ms` (`timedOut: true`) |
| 9 | Two simultaneous pushes → no corruption | Live WSL2 proof: `sample-build-a` (`11.1s`) then `sample-build-b` (`4.76s`) serialized at `concurrency=1` |

## Finding 3: Idempotency Lifecycle (`deliveryId` Retention)
- **Risk:** BullMQ evicts old jobs (`removeOnComplete: 100`, `removeOnFail: 200`), so a replayed GitHub delivery could be accepted again after eviction.
- **Two-Tier Engineering Solution:**
  1. **Short-term (Redis):** Keep a lightweight TTL key `SET deployx:delivery:<id> 1 NX EX 86400` (24-hour TTL covers GitHub's retry window at negligible RAM cost).
  2. **Durable (Sprint 3 PostgreSQL + Prisma):** Add a **`UNIQUE` constraint on `Deployment.githubDeliveryId`** in PostgreSQL so idempotency survives Redis restarts, flushes, and job eviction permanently.
