# DeployX — Project Flow, Architecture & Execution Guide

> **Codename:** Project Alpha-001  
> **Role:** Junior Software Development Engineer (Platform Engineering)  
> **Goal:** Build a production-grade, self-hosted PaaS (mini Vercel/Render) with **₹0 / $0 investment** that is **2027 resume-ready** and demonstrates real DevOps & backend infrastructure skills.  
> **Core Rule:** *Do NOT jump to the React UI first. Build and prove the infrastructure engine step-by-step.*

---

## 1. Zero-Cost & 2027 Market-Trend Strategy

To keep this project **$0** while making it look like a **senior-level 2027 Platform Engineering product** on your resume:

| Area | $0 / Free Choice | Why it's 2027 Resume-Ready |
| :--- | :--- | :--- |
| **OS & Containers** | **WSL2 (Ubuntu 24.04)** + **Docker Engine (CE)** inside WSL2 (or Docker Desktop) | Running Docker Engine directly inside WSL2 Ubuntu uses **far less RAM** than Docker Desktop GUI (critical on an 8 GB RAM laptop). |
| **Build Engine** | **Docker BuildKit** + multi-stage builds | Industry standard for fast, cached, reproducible container builds. |
| **Reverse Proxy & TLS** | **Traefik v3** + local wildcard (`*.localhost` / `*.lvh.me`) + Let's Encrypt ready config | Automatic Docker label discovery, zero-downtime routing, and TLS termination. |
| **Queue & State** | **PostgreSQL + Redis + BullMQ** (all in Docker Compose) | Asynchronous job queues prevent webhook timeouts and decouple API from heavy builds. |
| **GitHub Integration** | **GitHub App** (free on GitHub) + **Cloudflare Tunnel / smee.io** (free) | Real webhook signature verification (HMAC SHA-256) + short-lived installation tokens—never raw PATs. |
| **Free Cloud Hosting (Sprint 6)** | **Oracle Cloud Always Free** (ARM/AMD) or **local tunnel demo + Fly.io/Render free tier for control plane** | Proves live deployment without paying for AWS/GCP. |
| **Testing & CI** | **Vitest + Playwright + GitHub Actions** (free for public repos) | Automated tests + CI/CD pipeline = strong engineering signal. |

---

## 2. Master Sprint Flow (Strict Order — Do Not Skip)

### Sprint 1 — Infrastructure Foundation (`DX-001`)  ⬅️ **CURRENT SPRINT**
- [x] **Step 1.0:** Inspect local environment & submit **Infrastructure Readiness Report**.
- [x] **Step 1.1 (`DX-001.1`):** Enable CPU Virtualization (VT-x) in BIOS & install WSL2 (Ubuntu 24.04).
- [x] **Step 1.2 (`DX-001.2`):** Install & configure Docker Engine + BuildKit (`docker run hello-world`).
- [x] **Step 1.3 (`DX-001.3`):** Practice Docker images, layers, containers, volumes, and networks.
- [x] **Step 1.4 (`DX-001.4`):** Create a minimal sample Node.js app (health endpoint `/health` + `/`).
- [x] **Step 1.5 (`DX-001.5`):** Write a production-ready multi-stage `Dockerfile` (non-root user, `.dockerignore`).
- [x] **Step 1.6 (`DX-001.6`):** Build & run the app inside a container.
- [x] **Step 1.7 (`DX-001.7`):** Configure port mapping (`-p 3000:3000`).
- [x] **Step 1.8 (`DX-001.8`):** Apply CPU (`--cpus`), memory (`--memory`), and security restrictions (`--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`).
- [x] **Step 1.9 (`DX-001.9`):** Test container failure & auto-recovery (`--restart`, `HEALTHCHECK`, killing process).
- [x] **Step 1.10 (`DX-001.10`):** Document architecture, commands, and `README.md` so any developer can clone & run it.

### Sprint 2 — Build Engine (`DX-002`)  ⬅️ **CURRENT SPRINT** (21 Dec – 28 Dec 2026)
- [x] **Step 2.1 (`DX-002.1` — Dec 22):** Backend architecture and project scaffolding (`Node.js 22 + TypeScript + Express`, Zod env validation, centralized error handler, clean routes/services/workers/config separation).
- [x] **Step 2.2 (`DX-002.2` — Dec 23):** Redis + BullMQ integration (`docker-compose.yml` for Redis, async build queue, `202 Accepted`, retry backoff, delivery-ID deduplication, `concurrency: 1` on 8 GB RAM).
- [x] **Step 2.3 (`DX-002.3` — Dec 24):** GitHub App setup and webhook receiver (`POST /api/webhooks/github`, free `smee.io` / Cloudflare Tunnel for local delivery).
- [x] **Step 2.4 (`DX-002.4` — Dec 25):** HMAC SHA-256 signature verification (`crypto.timingSafeEqual`), invalid signature → `401`, duplicate delivery ignored, deleted branch ignored.
- [x] **Step 2.5 (`DX-002.5` — Dec 26):** Build worker and exact-commit repository cloning into isolated temp dir (`--no-checkout` + `git checkout <sha>` + cleanup in `finally`).
- [x] **Step 2.6 (`DX-002.6` — Dec 27):** BuildKit integration, stdout/stderr log capture, build timeout, resource limits, image tagged `<repo>:<short-sha>`.
- [x] **Step 2.7 (`DX-002.7` — Dec 28):** Integration tests (all 9 acceptance criteria via Vitest), end-to-end live GitHub push demo & final documentation.

**Sprint 2 Acceptance Criteria:** Valid push → job queued | Invalid sig → `401` | Duplicate delivery → skipped | Deleted branch → ignored | Redis down → graceful error | Build succeeds → image created | Build fails → error status + logs | Build timeout → killed | Two simultaneous pushes → serialized safely (`concurrency: 1`).

### Sprint 3 — Deployment Engine (`DX-003`)  ⬅️ **CURRENT SPRINT** (23 Dec 2026 – 2 Jan 2027)
- [x] **Step 3.1 (`DX-003.1` — Dec 24):** PostgreSQL integration + database architecture proposal approved with 4 revisions.
- [x] **Step 3.2 (`DX-003.2` — Dec 25):** Prisma schema (`User`, `Project`, `Deployment`, `WebhookEvent`, `BuildLog`, `EnvVar`, composite FK, keyVersion, `seq`) and migrations.
- [x] **Step 3.3 (`DX-003.3` — Dec 26):** Deployment API (`POST /api/deployments`, status queries, validation).
- [x] **Step 3.4 (`DX-003.4` — Dec 28):** Container runtime manager (create, start, stop, inspect containers).
- [x] **Step 3.5 (`DX-003.5` — Dec 30):** Runtime security & isolated Docker networks (build vs. app runtime network, no Docker socket in user containers).
- [x] **Step 3.6 (`DX-003.6` — Jan 1):** Health checks & deployment lifecycle (`QUEUED → PREPARING → STARTING → HEALTHY | FAILED | STOPPED`).
- [x] **Step 3.7 (`DX-003.7` — Jan 2):** Integration testing, host-kernel isolation documentation & final sign-off.

### Sprint 4 — Networking & HTTPS (`DX-004`)  ⬅️ **CURRENT SPRINT** (23 Dec – 30 Dec 2026)
- [x] **Step 4.1 (`DX-004.1` — Dec 24):** Fix four Sprint 3 review findings (`DX-003-R1` – `DX-003-R4`).
- [x] **Step 4.2 (`DX-004.2` — Dec 25):** Add Traefik v3 to `docker-compose.yml` (`exposedByDefault=false`, `deployx-apps` network, read-only socket).
- [x] **Step 4.3 (`DX-004.3` — Dec 26):** Dynamic subdomain routing labels (`Host('<app>.localhost')`, strict subdomain injection guard).
- [x] **Step 4.4 (`DX-004.4` — Dec 27):** Generate local dev TLS certificates (`infra/traefik/certs/`, gitignored) & verify HTTPS.
- [x] **Step 4.5 (`DX-004.5` — Dec 29):** Health-aware traffic switching labels (`loadbalancer.healthcheck.path=/health`).
- [x] **Step 4.6 (`DX-004.6` — Dec 30):** Integration tests & live `https://myapp.localhost` verification.

### Sprint 5 — Control Plane Dashboard (`DX-005`)  ⬅️ **CURRENT SPRINT** (24 Dec 2026 – 4 Jan 2027)
- [x] **Step 5.1 (`DX-005.1` — Dec 24):** Dashboard architecture & UI design proposal approved with conditions (`R1` CSRF/cookie, `R2` Socket.IO join-before-query replay, `R3` rollback image-existence check, `R4` `STOPPED` clarity & configurable `healthPath`).
- [x] **Step 5.2 (`DX-005.2` — Dec 25):** React + Vite + TypeScript + Tailwind + shadcn/ui setup (`apps/web`).
- [x] **Step 5.3 (`DX-005.3` — Dec 27):** Authentication & protected routes (`deployx_session` HTTP-only cookie, `X-CSRF-Token`, `Origin` validation, revocation).
- [x] **Step 5.4 (`DX-005.4` — Dec 29):** Projects & deployment history dashboard (`apps/web` wired to `/api/projects` & `/api/deployments`).
- [x] **Step 5.5 (`DX-005.5` — Dec 31):** Socket.IO live build/runtime log streaming (auth + join-before-query `seq > lastSeq` backfill).
- [x] **Step 5.6 (`DX-005.6` — Jan 2):** One-click rollback API & UI (`docker image inspect` check, immutable new deployment record).
- [x] **Step 5.7 (`DX-005.7` — Jan 4):** Live browser demo verified (`deployx-demo.localhost` `HEALTHY`, live logs, rollback UI) & final Sprint 5 sign-off.

### Sprint 6 — QA, Security & Client Delivery (`DX-006`)  ✅ **COMPLETE**
- [x] Security audit & threat-model documentation ([SECURITY_THREAT_MODEL.md](./docs/SECURITY_THREAT_MODEL.md)).
- [x] Traffic-shift blue-green test (`DX-007.2`): **`98/100` `200 OK`, `2` failed** (`OLD_HITS=69` → `NEW_HITS=29` via `containerHostname`; zero downtime **not** yet proven until `docker rm -f` drops are eliminated).
- [x] Vitest suite (`21/21 passed`) + full-stack production builds (`apps/web` `115.54 kB` gzip, `services/build-engine` `0` TS errors).
- [x] 2027 resume bullets & \$0 live public link guide ([RESUME_AND_DEPLOY_GUIDE.md](./docs/RESUME_AND_DEPLOY_GUIDE.md)).
- [x] Living job interview sheet ([INTERVIEW_PREP.md](./INTERVIEW_PREP.md) — **Q1–Q38**).

---

## 3. Mandatory Engineering Rules (Every Session)

1. **Understand before implementing:** Never keep code you cannot explain line-by-line.
2. **Git discipline:** Feature branches (`feat/dx-001-sample-app`), small meaningful commits, no giant single commits.
3. **Report blockers clearly:** Goal → What you tried → What happened → Root cause → Help needed.
4. **Security first:** Never run untrusted code on the host, never expose Docker socket to user containers, never commit `.env` or secrets.
5. **Prove it works:** Terminal outputs, curl responses, and container stats—not just code screenshots.
6. **End-of-session Daily Engineering Report:** Always fill out the 8-section report before ending.

---

## 4. Current Status Tracker

### DX-007 — Public Launch & Career Packaging (Option B: Always-On \$0 Free Forever)  ⬅️ **CURRENT**
- [x] **`DX-007.1`:** Fixed stale Sprint 1 architecture wording in `README.md`.
- [x] **`DX-007.2`:** Strengthened blue-green cutover proof (`verify-zero-downtime.sh` checks real `OLD_HITS` → `NEW_HITS` via `containerHostname`).
- [ ] **`DX-007.3`:** Publish Option B always-on \$0 HTTPS demo (Frontend: **Vercel / Cloudflare Pages** + Backend/Docker/Traefik: **Oracle Cloud Always Free**).
- [ ] **`DX-007.4`:** Verify login, dashboard, and live logs from an external browser.
- [x] **`DX-007.2`:** Strengthened blue-green cutover verified (`TOTAL=100 OK=98 FAIL=2`, `OLD_HITS=69` → `NEW_HITS=29`).
- [x] **`DX-007.3`:** Published 24/7 \$0 no-card public demo (**Vercel** `https://deploy-x-sigma.vercel.app/login` + **Render** `https://deployx-mldp.onrender.com` + **Neon Postgres 18** + **Upstash Redis**).
- [x] **`DX-007.4`:** Verified login, dashboard, and live sequential Socket.IO logs (`1..9`, `Healthy`, **0 console errors**) in an Incognito browser!
- [x] **`DX-007.5`:** Finalized ATS resume entry ([RESUME_AND_DEPLOY_GUIDE.md](./docs/RESUME_AND_DEPLOY_GUIDE.md)).
- [x] **`DX-007.6`:** Drafted ready-to-post LinkedIn announcement ([RESUME_AND_DEPLOY_GUIDE.md](./docs/RESUME_AND_DEPLOY_GUIDE.md)).

- [x] **`DX-008.1` (PT-07):** Fail-closed `GITHUB_WEBHOOK_SECRET` + strict `github.com` `clone_url` matching at both webhook & builder boundaries.
- [x] **`DX-008.2` (PT-08):** PostgreSQL partial unique index `one_inflight_deployment_per_project` + `P2002` → `409 DEPLOYMENT_IN_PROGRESS`.
- [x] **`DX-008.3` (PT-09):** Browser-bound OAuth exchange nonce + `Origin` check (login-CSRF test passing).
- [x] **`DX-008.4` (PT-10):** Removed orphaned legacy `POST /api/deployments`; rollback returns explicit `501` when runtime worker isn't connected.
- [x] **`DX-008.5`:** Aligned `README.md`, `PROJECT_FLOW.md`, and `SECURITY_THREAT_MODEL.md` with honest test counts & traffic-shift results.

- **Active Sprint:** `DX-008` Security Hardening Complete — Control-Plane Demo Acceptable | Public Multi-Tenant Hosting Not Approved
- **Live URLs:** Frontend `https://deploy-x-sigma.vercel.app/login` | Backend `https://deployx-mldp.onrender.com/health`
- **Hardening Completed:** `DX-004-R1` (`socket-proxy`), `DX-004-R2` (configurable `healthPath`), `DX-004-R3` (`ALLOWED_BASE_DOMAINS`), `DX-004-R4` (live blue-green zero-downtime cutover verified).
- **Interview Prep Sheet:** [INTERVIEW_PREP.md](./INTERVIEW_PREP.md) (updated every sprint)
- **Completed Engineering Records:**
  - **Sprint 1 (`DX-001`):** `https://github.com/sudhanshu9199/DeployX` | Branch: `feat/dx-001-infra-foundation` | Commit: `da77ee78d49dbbdccce814927214f02a832da33d` (`feat(dx-001): complete Sprint 1 infra foundation, hardened sample app, and docs`)
  - **Initial Roadmap:** Commit: `583caec` (`chore(dx-001): initialize DeployX project flow and sprint plan`)
- **Blockers / Constraints:**
  1. ~~Hardware Virtualization (`VirtualizationFirmwareEnabled`) is `False`~~ ✅ Resolved.
  2. ~~No WSL Linux distro installed yet~~ ✅ Resolved (`Ubuntu-24.04` on WSL2 with `systemd=true`).
  3. ~~Docker Engine is not installed yet inside Ubuntu 24.04~~ ✅ Resolved (`docker 29.10.1`, `buildx v0.39.1`).
  4. Total RAM is 7.75 GB → Keep BullMQ worker at **`concurrency: 1`** (one build at a time) + lightweight `redis:7-alpine` (`--maxmemory 64mb`).
