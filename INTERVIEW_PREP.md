# DeployX — Job Interview Prep Sheet (Living Document)

> Updated sprint-by-sprint as you build **DeployX (Project Alpha-001)**. Every answer below is based on **real engineering work and real bugs you actually solved** — not generic textbook lines.

---

## Sprint 1 (`DX-001`) — Linux, Docker & Container Security

### Q1. What is the difference between a Docker image and a Docker container?
- **Short answer:** An **image** is a read-only blueprint (stacked layers of OS + runtime + app code). A **container** is a live, isolated running process created from that image.
- **DeployX proof:** We built one image (`deployx-sample:v1`) and ran multiple containers from it with different resource caps and restart policies.

### Q2. Why did you use a multi-stage `node:22-alpine` Dockerfile?
- **Answer:** Multi-stage builds separate build tools/steps from the minimal production runtime image. `alpine` cuts OS bloat and attack surface, resulting in a smaller image (`61.6 MB` compressed), faster pulls, and fewer CVEs.

### Q3. Why run containers as a non-root user (`USER node`)?
- **Answer:** By default, container processes run as UID `0` (`root`). If an attacker exploits a bug inside the app, running as non-root (`USER node`) drastically limits what they can modify or escalate inside the container and reduces container-escape blast radius.

### Q4. How do you protect the host machine from buggy or malicious containers?
- **Answer:** Using Linux **cgroups** and security flags:
  - `--cpus="0.5"` (prevents CPU starvation / noisy neighbors)
  - `--memory="128m" --memory-swap="128m"` (hard RAM cap, disables swap abuse)
  - `--pids-limit=64` (blocks fork bombs)
  - `--read-only` (immutable root filesystem — proved `touch /tmp/hacked.txt` fails with `Read-only file system`)
  - `--cap-drop=ALL` & `--security-opt=no-new-privileges:true` (drops Linux root capabilities and blocks `setuid` escalation)
  - **Never** mount `/var/run/docker.sock` inside user containers.

### Q5. What is a `HEALTHCHECK` vs `--restart unless-stopped`?
- **Answer:**
  - `HEALTHCHECK` tells Docker whether the app inside the container is *actually ready to serve HTTP traffic* (not just whether the process is alive).
  - `--restart unless-stopped` automatically restarts the container on crash or daemon reboot (we proved `RestartCount=0` → `POST /crash` → `RestartCount=1`, `/health` restored).

### Q6. Why did you run Docker Engine natively inside WSL2 instead of Docker Desktop?
- **Answer:** On an 8 GB RAM laptop, Docker Desktop GUI adds significant memory overhead. Running Docker Engine CE directly inside WSL2 Ubuntu 24.04 (`systemd=true`) used far less RAM and mirrored a real Linux VPS.

### Q7. Tell me about a real Windows/WSL2 problem you hit and solved.
- **Answer:** Running `git init` inside Ubuntu on `/mnt/f/...` failed with `chmod: Operation not permitted` because NTFS mounted without Linux metadata permissions. We kept Git operations native on Windows PowerShell while running Docker builds inside Linux `ext4` (`/tmp/deployx-builds`) — solving the error and gaining 5–10× faster I/O.

---

## Sprint 2 (`DX-002`) — Async Build Engine, Queues & Cryptography

### Q8. Why not build the Docker image directly inside the Express webhook route?
- **Answer:** GitHub expects webhook responses within ~10 seconds. Docker builds take seconds to minutes. Pushing a job to **Redis + BullMQ** lets Express return **`202 Accepted`** immediately while a separate Worker process builds asynchronously.

### Q9. How do you verify GitHub webhooks securely?
- **Answer:** Compute HMAC SHA-256 over the **exact raw request bytes** (`rawBody` captured inside `express.json({ verify })`), compare against `X-Hub-Signature-256` using **`crypto.timingSafeEqual`** (prevents timing side-channel attacks), and reject mismatches with **`HTTP 401`**.

### Q10. Why capture `rawBody` instead of hashing `JSON.stringify(req.body)`?
- **Answer:** Re-stringifying parsed JSON can change whitespace or key order, causing valid signatures to fail verification.

### Q11. How do you prevent duplicate builds when GitHub retries a webhook?
- **Answer:** We use **idempotency**:
  - Short-term: BullMQ `jobId = X-GitHub-Delivery` + Redis TTL dedup key (`24h`).
  - Durable (Sprint 3): PostgreSQL `UNIQUE` constraint on `Deployment.githubDeliveryId` so retries are blocked even after BullMQ evicts old completed/failed jobs.

### Q12. Why clone with `git clone --no-checkout --filter=blob:none` and `git checkout --detach <sha>`?
- **Answer:** Builds must be **reproducible** — if a developer pushes 2 commits quickly, checking out branch `HEAD` could build the wrong commit. Partial blobless clone (`--filter=blob:none`) is also faster and uses less disk than cloning full history.

### Q13. How did you prevent shell command injection in your build worker?
- **Answer:** We used `child_process.spawn(cmd, args, { shell: false })` everywhere with strict input validation (`https://` only, 40-char hex SHA regex, path-traversal guard on `contextPath`).

### Q14. What is the difference between a transient error and `UnrecoverableError` in BullMQ?
- **Answer:** Network blips are transient and should retry with exponential backoff. Missing `Dockerfile` or invalid URLs are permanent user errors — wrapping them in `UnrecoverableError` stops wasted retries immediately.

### Q15. Tell me about the hardest debugging moment in Sprint 2.
- **Answer (Two real bugs!):**
  1. **Cross-OS `esbuild` binary mismatch:** `tsx watch` failed in Ubuntu because `node_modules` was installed on Windows (`@esbuild/win32-x64`). Fix: compile TypeScript (`tsc`) to pure JS and run `node dist/worker.js` — faster startup and lower RAM.
  2. **Hidden Redis collision:** Windows already had **Memurai** listening on `127.0.0.1:6379`, so the Windows API and Ubuntu Worker talked to two completely different Redis servers! Fix: run API, Worker, and Docker Redis together inside WSL2.

### Q16. What real performance metric did you measure with BuildKit caching?
- **Answer:** Running two simultaneous builds serialized at `concurrency: 1`:
  - Cold BuildKit build: **`11,086ms` (11.1s)**
  - Second build (BuildKit layer cache `CACHED`): **`4,760ms` (4.76s — 57% faster!)**

### Q17. Why isn't killing the `docker buildx` CLI process enough for hard isolation?
- **Answer:** `docker buildx build` delegates work to the shared Docker daemon's BuildKit driver. Using POSIX process groups (`detached: true` + `process.kill(-pid)`) cleans up local subprocesses, while true per-build hard CPU/RAM caps and cancellation require a dedicated `docker-container` BuildKit builder (or gVisor/Firecracker microVMs in multi-tenant production).

---

## Sprint 3 (`DX-003`) — PostgreSQL, Prisma & Deployment Engine

### Q18. Why PostgreSQL instead of MongoDB for a deployment platform?
- **Answer:** DeployX data is strongly relational (`User → Project → Deployment → BuildLog`, `Project → EnvVar`) with strict invariants (e.g., `UNIQUE(githubDeliveryId)`, foreign keys, atomic transactions when promoting a new active deployment). PostgreSQL gives ACID guarantees, transactional state transitions, composite indexes, and prevents orphan/duplicate deployment records.

### Q19. How do you ensure only one active deployment is live per project without race conditions?
- **Answer:** Store `activeDeploymentId` (nullable FK referencing `Deployment.id`) directly on the `Project` table, and update it inside a PostgreSQL **transaction** only *after* the new container passes its health check.

### Q20. How should you store environment variables safely in the database?
- **Answer:** Never store plaintext secrets. Encrypt each value using **AES-256-GCM** (authenticated encryption) with a per-secret random IV (nonce) + auth tag stored alongside ciphertext, keyed by a master secret loaded from runtime env/KMS (never committed to Git).

### Q21. How do you prevent Project A from accidentally referencing Project B's deployment as `activeDeploymentId`?
- **Answer:** A plain FK to `Deployment.id` cannot stop cross-project references. Use a **composite foreign key**: `Project(id, activeDeploymentId) → Deployment(projectId, id)` backed by `UNIQUE(projectId, id)` on `Deployment`. PostgreSQL enforces the invariant at the database engine level, and updates run inside a transaction.

### Q22. Why create a separate `WebhookEvent` table instead of putting `deliveryId` on `Deployment`?
- **Answer:** Not every webhook creates a deployment (e.g., deleted branches or `ping` events). A dedicated `WebhookEvent` table with `UNIQUE(provider, deliveryId)` durably deduplicates and audits *every* incoming webhook — while Redis handles fast short-term retries.

### Q23. Why include `keyVersion` on encrypted environment variables (`EnvVar`)?
- **Answer:** For **zero-downtime key rotation**. When rotating the AES-256-GCM master key, `keyVersion` identifies which key encrypted each row so old secrets remain decryptable during background re-encryption.

---

## Sprint 4 (`DX-004`) — Reverse Proxy, Traefik v3 & TLS

### Q24. Why did Traefik v3.3 return `404 page not found` on Docker Engine 29.x even when labels were valid?
- **Answer:** Checking `docker logs deployx-traefik` revealed `client version 1.24 is too old. Minimum supported API version is 1.40`. Traefik v3.3's bundled Go Docker SDK hardcoded API `1.24` (ignoring `DOCKER_API_VERSION=1.44`). Upgrading to **Traefik `v3.6`** restored dynamic Docker label discovery immediately.

### Q25. Why use `*.localhost` self-signed/local TLS in dev instead of Let's Encrypt?
- **Answer:** Let's Encrypt validates public DNS ownership and cannot issue public certificates for `localhost`. We use locally generated TLS certificates (`mkcert` / `openssl`, gitignored) in development and keep the Let's Encrypt ACME config ready for a real domain on a VPS.

---

## Sprint 4 (`DX-004`) — Traefik v3, Subdomains, TLS & Zero-Downtime Routing

### Q24. Why give Traefik `/var/run/docker.sock:ro` if you refuse to give it to user containers?
- **Answer:** Traefik is **trusted platform infrastructure** running with a read-only socket (`:ro`) and `exposedByDefault=false` solely to read container labels and dynamically route traffic. User containers run untrusted code, so giving *them* the Docker socket would allow full host takeover.

### Q25. Why can't Let's Encrypt issue certificates for `*.localhost`?
- **Answer:** Let's Encrypt validates public domain ownership (HTTP-01 / DNS-01 challenges). `*.localhost` is non-routable and local-only, so we use self-signed/local CA certs for dev (`infra/traefik/certs/`, gitignored) and enable Traefik's built-in ACME Let's Encrypt resolver only on a real VPS domain.

### Q26. How did you prevent Traefik rule-injection attacks?
- **Answer:** Before interpolating a user's subdomain into `Host(\`<subdomain>.localhost\`)`, we validate it strictly against `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`, rejecting backticks, spaces, or `|| PathPrefix(...)` payloads.

### Q27. Tell me about the real debugging issue you hit with Traefik v3 and Docker Engine 29.x.
- **Answer:** `https://myapp.localhost/health` returned `404` even though the container was `healthy` and HTTP→HTTPS `308` redirect worked. Inspecting `docker logs deployx-traefik` revealed `client version 1.24 is too old. Minimum supported API version is 1.40`. Upgrading Traefik to **`v3.6`** (which negotiates the modern Docker Engine API) immediately fixed discovery and served `{"status":"ok"}` over HTTPS.

### Q28. Why isn't database promotion alone enough for zero-downtime deployment?
- **Answer:** The database flip only updates metadata. True zero-downtime requires: (1) start new container, (2) pass health check, (3) let Traefik route traffic to the healthy new backend, (4) drain/stop the old container *after* traffic has switched.

### Q29. Does mounting `/var/run/docker.sock:/var/run/docker.sock:ro` make Docker API calls read-only?
- **Answer (Classic senior trap!):** **NO.** `:ro` only prevents modifying or deleting the socket *file* itself — a compromised container can still send privileged HTTP `POST` requests (e.g., create privileged containers or exec on the host). To truly restrict API calls, put a **`docker-socket-proxy`** (`POST=0`, `EXEC=0`, `CONTAINERS=1`, `NETWORKS=1`, `INFO=1`) on an `internal: true` network in front of Traefik.

### Q30. How do you handle Socket.IO authentication and reconnects without losing logs?
- **Answer:** Authenticate the WebSocket handshake in Socket.IO middleware using the user's session cookie/JWT, then verify project ownership before joining room `deployment:<id>`. On reconnect, the client sends `lastSeq` (from our deterministic `BuildLog.(deploymentId, seq)` index), and the server replays only missing rows where `seq > lastSeq` before resuming live events.

---

## Sprint 5 (`DX-005`) — Dashboard Security, WebSockets & Rollback

### Q31. What race condition exists when replaying missed WebSocket logs, and how do you eliminate it?
- **Answer:** If you query PostgreSQL (`seq > lastSeq`) *before* joining the Socket.IO room, a new log emitted between the query and `socket.join()` is permanently missed. **Fix:** (1) Authenticate, (2) verify ownership, (3) **`socket.join(room)` FIRST**, (4) query & replay `seq > lastSeq`, (5) deduplicate overlapping events client-side by `seq`.

### Q32. Is `SameSite=Lax` on an HTTP-only cookie enough to prevent CSRF?
- **Answer:** No — `SameSite=Lax` is defense-in-depth, not complete CSRF protection (e.g., browser edge cases, subdomain risks, or OAuth redirects). Combine HTTP-only cookies with an explicit **CSRF token**, **`Origin` header validation**, session expiration/invalidation, and strict OAuth **`state`** verification.

### Q33. Why must the backend check Docker image existence before executing a rollback?
- **Answer:** A PostgreSQL `Deployment` row storing `imageTag` does not guarantee the image wasn't pruned on the host. Verify with `docker image inspect <imageTag>` first, always create a **new immutable `Deployment` record** referencing the old image/commit, and fail clearly (or offer rebuild) if the image is gone.

### Q34. Why did Prisma throw `could not locate the Query Engine for runtime "debian-openssl-3.0.x"` in WSL2?
- **Answer:** Prisma Client was generated on **Windows** (`native` = `windows`), so the Linux query engine binary wasn't downloaded. Adding `binaryTargets = ["native", "debian-openssl-3.0.x"]` in `schema.prisma` and re-running `npx prisma generate` bundles both binaries so tests run on Windows while the API runs inside Linux WSL2 / Docker.

### Q34. Why did Vite proxy return `ECONNREFUSED 127.0.0.1:4000` even though the API was running in WSL2?
- **Answer:** WSL2 forwarded the Node wildcard `*:4000` socket on Windows **IPv6 (`::1:4000`)**, not IPv4 (`127.0.0.1:4000`). Targeting `http://localhost:4000` in Vite's proxy allowed dual-stack resolution and immediately connected `/api` and `/socket.io`.

### Q35. Tell me about a real React 19 StrictMode bug you caught in your live log viewer.
- **Answer:** PostgreSQL had all 52 sequential `BuildLog` rows (`1..52`), yet the browser skipped lines (`2, 5, 8, 11...`). Root cause: we mutated `seenSeqRef.current.add(seq)` *inside* `setLogs(prev => ...)`. React 19 StrictMode invokes updater functions twice, so the second call saw lines added during the first call and filtered them out. **Fix:** make the updater pure (`new Set(prev.map(l => l.seq))`) with zero ref mutations inside it.

---

## Sprint 6 (`DX-006`) — QA, Security Trade-offs & Scaling

### Q36. What are the biggest security limitations of a Docker-based PaaS MVP?
- **Answer:** Standard Docker containers share the host Linux kernel, so they are **not** a complete boundary against actively hostile multi-tenant code. Additionally, our MVP uses the shared `default` BuildKit daemon and `-e` env var flags. In production we would upgrade to **gVisor / Firecracker microVMs**, ephemeral rootless `buildkitd` builders, and tmpfs/Vault secret injection.

### Q37. How did you verify zero-downtime deployment?
- **Answer:** We ran a continuous HTTPS probe loop (`100ms` interval) against `https://deployx-demo.localhost/health` while spinning up a new healthy green container behind Traefik v3.6, waiting for health checks to pass, and removing the old container — measuring total requests, `200 OK` responses, and failed requests directly.

### Q38. How would you scale DeployX from 1 laptop to 10,000 developers?
- **Answer:** (1) Replace the in-memory session revocation Set with Redis `SETEX`. (2) Switch Socket.IO cross-process tailing to Redis Streams / Pub/Sub adapter so multiple API replicas fan out logs with sub-50ms latency. (3) Push built images to a container registry (GHCR/ECR) and run stateless build workers on autoscaling spot VMs isolated with Firecracker microVMs.

### Q39. Why wasn't checking `/health` `200 OK` alone enough to prove blue-green zero-downtime cutover?
- **Answer:** If a proxy misroutes or fails to register the new container, `/health` still returns `200 OK` from the old container until it dies. A proper proof probes `/` (returning `containerHostname`) to verify **both** that the old hostname served traffic *before* cutover, the new hostname served traffic *after* cutover, and **zero** requests failed during the transition.

### Q39. Why did your strengthened blue-green cutover test show `98/100` (`FAIL=2`) instead of `100/100`?
- **Answer (Honest production insight!):** Probing `/` verified traffic genuinely shifted from **`72056f9a883d` (`OLD_HITS=69`)** to **`fd4a558e1975` (`NEW_HITS=29`)**. Using `docker rm -f` killed the old container immediately while Traefik still held ~2 in-flight requests. True zero-drop cutover uses a **drain window + graceful `SIGTERM` (`docker stop --time 10`)** after the proxy stops routing new traffic to the old backend.
