# DeployX — Security Audit & Threat Model (MVP)

## 1. Controls Implemented & Verified

| Surface | Control | Verified In |
| :--- | :--- | :--- |
| **Webhook authenticity** | Raw-body HMAC SHA-256 (`crypto.timingSafeEqual`) | `githubWebhook.ts` + Vitest |
| **Webhook replay / idempotency** | BullMQ `jobId` + durable PostgreSQL `WebhookEvent` `UNIQUE(provider, deliveryId)` (`P2002`) | `webhook.route.ts` + Vitest |
| **Session & CSRF protection** | Signed HTTP-only `SameSite=Lax` cookie, `X-CSRF-Token`, `Origin` allowlist, 24h expiry, revocation | `sessionAuth.ts` + `requireAuth.ts` |
| **Secrets at rest** | AES-256-GCM with unique random 12-byte IV, `authTag`, and `keyVersion` for rotation | `secrets.ts` + Vitest |
| **Startup config hardening** | Fail-fast outside `test` mode if `ENCRYPTION_MASTER_KEY` is missing/zero or `SESSION_SECRET < 32` chars | `env.ts` |
| **Cross-tenant DB integrity** | Composite FK `Project(id, activeDeploymentId) -> Deployment(projectId, id)` + ownership scoping | `schema.prisma` + routes |
| **Command injection** | `spawn(..., { shell: false })`, `https://` only, 40-char SHA regex, `../` traversal guard | `processRunner.ts` + `dockerBuilder.ts` |
| **Proxy / Docker API access** | `tecnativa/docker-socket-proxy` (`POST=0`, `BUILD=0`, `EXEC=0`) on `internal: true` network | `docker-compose.yml` |
| **Traefik rule injection** | `SUBDOMAIN_REGEX` + `ALLOWED_BASE_DOMAINS` allowlist + configurable `healthPath` | `containerRuntime.ts` + Vitest |
| **Runtime container hardening** | Non-root `USER node`, `cpus=0.5`, `memory=128m`, `pids-limit=64`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`, log rotation `10m×3` | `containerRuntime.ts` + smoke test |
| **Socket.IO log authorization** | Handshake cookie auth + DB ownership check + join-before-query (`seq > lastSeq`) replay | `logHub.ts` |
| **Rollback safety** | `docker image inspect` existence check (`409` if pruned) + immutable new `Deployment` record | `deployment.route.ts` |

## 2. Known MVP Limitations & Production Upgrade Path

> **Important:** Do **not** expose this MVP to untrusted public multi-tenant users without the production upgrades below.

1. **Shared Linux kernel (Container Escape Risk):** Standard Docker containers share the host kernel. **Upgrade:** Run untrusted builds/apps inside **gVisor** (`runsc`) or **Firecracker microVMs**.
2. **Shared BuildKit daemon:** `docker buildx build --load` uses the shared `default` driver. **Upgrade:** Ephemeral per-build rootless `buildkitd` container with strict cgroup CPU/RAM quotas and gRPC cancellation.
3. **Secrets via `docker run -e`:** Environment variables injected via `-e` are inspectable by anyone with Docker daemon access. **Upgrade:** Mount tmpfs secret files (`0400`) or pull at boot from Vault / KMS.
4. **In-memory session revocation:** `revokedJtis` Set resets on API restart and doesn't share across replicas. **Upgrade:** Store revoked JTIs in Redis (`SETEX`) or PostgreSQL.
5. **Dev login vs. GitHub OAuth:** Local `/api/auth/dev-login` is disabled when `NODE_ENV=production`. **Upgrade:** Wire GitHub App OAuth with cryptographic `state` validation and PKCE.
6. **Self-signed local TLS:** `*.localhost` uses local `openssl` certs. **Upgrade:** Enable the commented Traefik Let's Encrypt ACME resolver on a public VPS domain.
