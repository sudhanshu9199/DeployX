# DeployX

> **Codename:** Project Alpha-001  
> **Live Frontend:** https://deploy-x-sigma.vercel.app/login  
> **Live API Health:** https://deployx-mldp.onrender.com/health  
> **Goal:** A self-hosted, lightweight deployment platform (mini Vercel/Render) that builds and runs real applications from GitHub repositories inside isolated Docker containers.

**Product promise:** *Connect your GitHub repository. Push your code. Get a live application.*

For the full sprint roadmap, $0 infrastructure strategy, and engineering rules, see [PROJECT_FLOW.md](./PROJECT_FLOW.md).

---

## Architecture (All 6 Sprints Complete)

```mermaid
flowchart LR
    User["Browser / GitHub"] -->|HTTPS :443| Traefik["Traefik v3.6\n(via Socket Proxy POST=0)"]
    User -->|React 19 UI| Web["apps/web\n(Vite + Tailwind + shadcn/ui)"]
    Web -->|/api & /socket.io| API["Build Engine API\n(Express 5 + Cookie/CSRF)"]
    API -->|Queue| Redis["Redis 7 + BullMQ\n(concurrency=1)"]
    API -->|State & Logs| PG["PostgreSQL 16 + Prisma\n(Composite FK + WebhookEvent)"]
    Redis --> Worker["Build Worker\n(Exact SHA + BuildKit)"]
    Worker -->|deployx-apps| App["Hardened App Container\n(read-only, non-root, log rotation)"]
    Traefik -->|Health-aware routing| App
```

- **Control Plane (`apps/web`):** React 19 + Vite + TypeScript + Tailwind v4 + shadcn/ui (`115.54 kB` gzip JS), HTTP-only cookie + CSRF auth, live sequence-ordered Socket.IO logs, image-verified rollbacks.
- **API & Queue (`services/build-engine`):** Express 5, raw-body HMAC SHA-256 webhooks (`timingSafeEqual`), durable `WebhookEvent` deduplication, Redis + BullMQ async builds (`concurrency=1`).
- **Build & Runtime:** Exact-commit cloning, BuildKit caching (`57%` faster repeat builds), hardened runtime containers on isolated `deployx-apps` network behind **Traefik v3.6** + **Docker Socket Proxy (`POST=0`, `EXEC=0`)**.

---

## Prerequisites

- **Linux** or **Windows 11 with WSL2 (Ubuntu 24.04)**
- **Docker Engine** with **BuildKit (`docker buildx`)**
  - Tested on: Docker Engine `29.10.1`, Buildx `v0.39.1` (Ubuntu 24.04 LTS on WSL2)
- **Git**

---

## Quickstart — Run the Sample App in Docker (`DX-001`)

Clone the repository and navigate to the sample Node.js app:

```bash
git clone https://github.com/sudhanshu9199/DeployX.git
cd DeployX/samples/node-app
```

### 1. Build the Image with BuildKit

```bash
DOCKER_BUILDKIT=1 docker build -t deployx-sample:v1 .
```

The multi-stage [Dockerfile](./samples/node-app/Dockerfile):
- Uses `node:22-alpine` for a minimal attack surface and image size.
- Runs as the non-root `node` user (`USER node`).
- Includes a built-in `HEALTHCHECK` polling `/health` every 15s.
- Uses exec-form `CMD` so Node receives `SIGTERM` directly for graceful shutdown.

### 2. Run with Resource Limits, Security Hardening & Auto-Recovery

```bash
docker run -d \
  --name dx-sample \
  -p 3000:3000 \
  --cpus="0.5" \
  --memory="128m" \
  --memory-swap="128m" \
  --pids-limit=64 \
  --read-only \
  --cap-drop=ALL \
  --security-opt=no-new-privileges:true \
  --restart unless-stopped \
  deployx-sample:v1
```

| Flag | Purpose |
| :--- | :--- |
| `-p 3000:3000` | Maps host port `3000` to container port `3000`. |
| `--cpus="0.5"` | Caps container CPU to 50% of 1 core. |
| `--memory="128m" --memory-swap="128m"` | Hard 128 MiB RAM limit with swap disabled. |
| `--pids-limit=64` | Prevents fork bombs by capping processes/threads. |
| `--read-only` | Mounts the container root filesystem read-only. |
| `--cap-drop=ALL` | Drops all Linux root capabilities. |
| `--security-opt=no-new-privileges:true` | Blocks privilege escalation via `setuid`. |
| `--restart unless-stopped` | Automatically restarts the container if it crashes. |

### 3. Verify It Works

```bash
# Container status & health
docker ps

# Test endpoints
curl http://localhost:3000/
curl http://localhost:3000/health

# Check live resource limits
docker stats --no-stream dx-sample

# Security check: writing to filesystem must fail
docker exec dx-sample touch /tmp/test.txt
# Expected: touch: /tmp/test.txt: Read-only file system
```

### 4. Test Crash & Auto-Recovery (Optional)

Enable the controlled crash endpoint with `-e ENABLE_CRASH_TEST=true`:

```bash
docker rm -f dx-sample
docker run -d \
  --name dx-sample-recovery \
  -p 3000:3000 \
  --cpus="0.5" \
  --memory="128m" \
  --memory-swap="128m" \
  --pids-limit=64 \
  --read-only \
  --cap-drop=ALL \
  --security-opt=no-new-privileges:true \
  --restart unless-stopped \
  -e ENABLE_CRASH_TEST=true \
  deployx-sample:v1

docker inspect -f 'RestartCount={{.RestartCount}} Status={{.State.Status}}' dx-sample-recovery
curl -X POST http://localhost:3000/crash
sleep 3
docker inspect -f 'RestartCount={{.RestartCount}} Status={{.State.Status}}' dx-sample-recovery
curl http://localhost:3000/health
```

### 5. Clean Up

```bash
docker rm -f dx-sample dx-sample-recovery
```

---

## Sprint 1 (`DX-001`) Verification Results

| Check | Verified Output |
| :--- | :--- |
| Build & Healthcheck | `Up 12 seconds (healthy)` on `0.0.0.0:3000->3000/tcp` |
| `/health` endpoint | `{"status":"ok","uptimeSeconds":53}` |
| Memory cap (`docker stats`) | `65.61MiB / 128MiB` (`51.26%`) |
| Read-only filesystem | `touch: /tmp/hacked.txt: Read-only file system` |
| Auto-recovery | `RestartCount=0` → `POST /crash` → `RestartCount=1 Status=running` |

---

## Sprint 2 (`DX-002`) — Build Engine Verification Results

| Test / Criterion | Verified Result |
| :--- | :--- |
| Valid signed GitHub push | `HTTP 202 queued` → BullMQ job enqueued |
| Invalid webhook signature | `HTTP 401 INVALID_SIGNATURE` (`timingSafeEqual`) |
| Duplicate delivery ID | `HTTP 200 duplicate` (idempotent `jobId`) |
| Deleted branch push | `HTTP 200 ignored` (`deleted_branch`) |
| Missing Dockerfile | Clean failure log + `UnrecoverableError` (no wasted retries) |
| Build succeeds (BuildKit) | `deployx/sudhanshu9199/deployx:da77ee7` (`61.6MB` compressed) |
| Two simultaneous pushes | Serialized at `concurrency=1`: Build A `11.1s` → Build B `4.76s` (`CACHED`, **57% faster**) |
| Unit tests (`vitest run`) | `6/6 passed` (`7ms`) |

### Run Build Engine Locally

```bash
# 1. Start Redis (inside Ubuntu WSL2)
docker compose up -d redis

# 2. Build & run tests (Node 22)
cd services/build-engine
npm install
npm run build
npm test

# 3. Start API and Worker (in two Ubuntu WSL2 terminals)
npm run start:api
npm run start:worker

# 4. Run end-to-end webhook verification
node scripts/send-test-webhook.mjs
```

---

## Sprint 3 (`DX-003`) — Deployment Engine Verification Results

| Component / Criterion | Verified Result |
| :--- | :--- |
| PostgreSQL + Prisma migration | `20261222182158_init_deployx_schema` applied (`postgres:16-alpine`, `256m` cap) |
| Cross-project active deployment | Composite FK `Project(id, activeDeploymentId) → Deployment(projectId, id)` |
| Durable webhook idempotency | `WebhookEvent` with `UNIQUE(provider, deliveryId)` |
| Secret encryption | AES-256-GCM with unique random 12-byte IV, `authTag`, and `keyVersion` |
| Deterministic build logs | `BuildLog` with `UNIQUE(deploymentId, seq)` + `INDEX(deploymentId, seq)` |
| Isolated runtime & log rotation | `LogDriver=json-file Config=map[max-file:3 max-size:10m] Networks=deployx-apps` |
| Test suite (`vitest run`) | `15/15 passed` (`699ms`) |

---

## Sprint 4 (`DX-004`) — Networking & HTTPS Verification Results

| Check / Criterion | Verified Result |
| :--- | :--- |
| Traefik v3.6 reverse proxy | Started on `deployx-apps` (`96m` limit, `:ro` socket only on Traefik) |
| HTTP → HTTPS redirect | `HTTP/1.1 308 Permanent Redirect → https://myapp.localhost/health` |
| Dynamic HTTPS subdomain routing | `https://myapp.localhost/health` → `{"status":"ok","uptimeSeconds":408}` |
| Subdomain rule-injection guard | Rejects invalid subdomains (`bad\` || PathPrefix(...)`, leading dashes) |
| Test suite (`vitest run`) | `19/19 passed` (`461ms`) |

---

## Sprint 5 & 6 (`DX-005` / `DX-006`) — Dashboard, Zero-Downtime & Final Verification

| Check / Criterion | Verified Result |
| :--- | :--- |
| React 19 Control Plane (`apps/web`) | `tsc --noEmit` `0` errors, `vite build` **`115.54 kB` gzip JS / `5.33 kB` gzip CSS** |
| Live Dashboard → Container Deploy | `https://deployx-demo.localhost/health` → `{"status":"ok","uptimeSeconds":101}` |
| Cross-process Socket.IO Logs | `52` sequential `BuildLog` rows (`1..52`), join-before-query replay (`DX-005.1-R2`) |
| Blue-Green Traffic Shift (`DX-007.2`) | **`TOTAL=100 OK=98 FAIL=2`** (`OLD_HITS=69` → `NEW_HITS=29` via `containerHostname`; **zero downtime NOT yet proven** due to 2 drops during `docker rm -f`) |
| Backend Security & Test Suite (`vitest run`) | **`30/30 passed`** (webhook crypto, fail-closed `clone_url`, `P2002` lock, browser-bound OAuth nonce, SSRF, CSRF, timeout kill, AES-256-GCM, Traefik) |

### Documentation Index
- [PROJECT_FLOW.md](./PROJECT_FLOW.md) — Complete Sprint 1–7 execution tracker
- [INTERVIEW_PREP.md](./INTERVIEW_PREP.md) — 39 real project-based interview Q&As (Q1–Q39)
- [docs/SECURITY_THREAT_MODEL.md](./docs/SECURITY_THREAT_MODEL.md) — Controls implemented & MVP production upgrade path
- [docs/RESUME_AND_DEPLOY_GUIDE.md](./docs/RESUME_AND_DEPLOY_GUIDE.md) — 2027 resume bullets & \$0 live public link guide

---

## Security Notes & MVP Limitations

- The Docker socket (`/var/run/docker.sock`) is **never** mounted inside user application containers.
- Standard Docker containers share the host Linux kernel and are **not** a complete security boundary against actively hostile code (production multi-tenant isolation requires stronger sandboxing such as gVisor or Firecracker microVMs).
- Build containers and runtime containers run on separate isolated Docker networks (`deployx-apps` for runtime traffic).
- Secrets and `.env` files are never committed to Git.

---

## Repository Structure

```text
DeployX/
├── PROJECT_FLOW.md                 # Master Sprint 1–7 plan & status tracker
├── INTERVIEW_PREP.md               # 39 real project-based interview Q&As
├── README.md                       # Architecture, quickstart & verified metrics
├── docker-compose.yml              # Redis 7, Postgres 16, Socket Proxy & Traefik v3.6
├── apps/
│   └── web/                        # React 19 + Vite + TypeScript + Tailwind + shadcn/ui dashboard
├── docs/
│   ├── SECURITY_THREAT_MODEL.md    # Verified controls & MVP upgrade path
│   └── RESUME_AND_DEPLOY_GUIDE.md  # Resume entry, LinkedIn post & $0 no-CC deploy guide
├── infra/
│   └── traefik/                    # Dynamic TLS config (certs gitignored)
├── samples/
│   └── node-app/                   # Hardened sample Node.js app & multi-stage Dockerfile
└── services/
    └── build-engine/               # Express 5 API, BullMQ worker, Prisma schema, Socket.IO & tests
```
