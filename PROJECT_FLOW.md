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

### Sprint 2 — Build Engine (`DX-002`)
- GitHub App setup + webhook receiver (HMAC SHA-256 verification).
- Redis + BullMQ job queue (webhook enqueues build job, returns `202 Accepted` immediately).
- Ephemeral build worker: clone repo in isolated temp dir, detect runtime/Dockerfile, build image via BuildKit, stream build logs.

### Sprint 3 — Deployment Engine (`DX-003`)
- PostgreSQL + Prisma schema (`User`, `Project`, `Deployment`, `BuildLog`, `EnvVar`).
- Container runtime manager: start app container with strict CPU/RAM/network limits, **no Docker socket mounted inside user containers**.
- Separate build network vs. app runtime network.

### Sprint 4 — Networking & HTTPS (`DX-004`)
- Traefik v3 reverse proxy reading Docker labels dynamically.
- Subdomain routing (`<app>.deployx.localhost` locally, `<app>.yourdomain` in prod) + Let's Encrypt TLS config.
- Zero-downtime cutover: health check passes on new container before Traefik routes traffic and old container stops.

### Sprint 5 — Production Features (`DX-005`)
- React + Vite + TypeScript + Tailwind + shadcn/ui dashboard (ONLY built after engine works!).
- Real-time build & runtime logs via Socket.IO.
- Encrypted environment variables (AES-256-GCM).
- One-click rollback to previous working image tag.

### Sprint 6 — QA, Security & Client Delivery (`DX-006`)
- Security audit & threat-model documentation (container escape limits, resource quotas, secret handling).
- Vitest unit/integration tests + Playwright E2E test.
- Load test & final production demo + resume bullet points.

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

- **Active Sprint:** Sprint 1 (`DX-001`) Complete → Ready for Sprint 2 (`DX-002`: Build Engine)
- **Active Step:** Commit & push Sprint 1 (`feat/dx-001-infra-foundation`), open PR to `main`, and submit final `DX-001` report.
- **Blockers Identified:**
  1. ~~Hardware Virtualization (`VirtualizationFirmwareEnabled`) is `False`~~ ✅ Resolved (WSL2 Ubuntu 24.04 running).
  2. ~~No WSL Linux distro installed yet~~ ✅ Resolved (`Ubuntu-24.04` on WSL2 with `systemd=true`).
  3. ~~Docker Engine is not installed yet inside Ubuntu 24.04~~ ✅ Resolved (`docker run --rm hello-world` succeeded).
  4. Total RAM is 7.75 GB (WSL2 currently allocated 3.7 GiB) → Running lightweight **Docker Engine inside WSL2** (no Docker Desktop GUI).
