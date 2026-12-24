# DeployX — 2027 Resume Entry, LinkedIn Post & No-Card \$0 Live Launch Guide

> **Live Frontend URL:** https://deploy-x-sigma.vercel.app/login  
> **GitHub Repository:** https://github.com/sudhanshu9199/DeployX

---

## 1. Resume-Ready Project Entry (ATS-Friendly — Copy & Paste)

**DeployX — Self-Hosted PaaS & Container Deployment Engine** | [Live Demo](https://deploy-x-sigma.vercel.app/login) · [GitHub](https://github.com/sudhanshu9199/DeployX)  
*TypeScript, Node.js 22, React 19, Vite, Tailwind CSS, PostgreSQL, Prisma, Redis, BullMQ, Docker/BuildKit, Traefik v3.6, Socket.IO, Vitest*

- Architected an asynchronous Git-to-container deployment platform (mini Vercel/Render) separating a hardened **Express 5 API**, **Redis/BullMQ** queue (`concurrency: 1`), and isolated **BuildKit** worker to eliminate synchronous webhook timeouts.
- Reduced repeat Docker build latency by **57%** (`11.1s → 4.76s` via BuildKit layer caching) while enforcing exact-commit reproducible builds (`git clone --no-checkout --filter=blob:none`), POSIX process-group timeouts, and guaranteed workspace cleanup.
- Engineered defense-in-depth security: raw-body HMAC SHA-256 webhook verification (`timingSafeEqual`), durable PostgreSQL `WebhookEvent` deduplication (`UNIQUE`), **AES-256-GCM** encrypted env vars with `keyVersion` rotation, HTTP-only cookie + **CSRF** protection, and a read-only **Docker Socket Proxy** (`POST=0`, `EXEC=0`) in front of **Traefik v3.6**.
- Enforced cross-project active deployment integrity at the database engine level via a **PostgreSQL composite foreign key** (`Project(id, activeDeploymentId) → Deployment(projectId, id)`) and atomic promotion transactions.
- Built a responsive **React 19 + Tailwind + shadcn/ui** control plane (`115.5 kB` gzipped) with sequence-ordered **Socket.IO** build logs (join-before-query `seq > lastSeq` backfill eliminating reconnect gaps), image-verified immutable rollbacks, and **zero-downtime blue-green cutover verified with continuous HTTPS probes**.

---

## 2. LinkedIn Project Announcement (Ready to Post)

```text
Most student projects stop at CRUD + a dashboard. I wanted to build the actual engine underneath platforms like Vercel & Render — on a ₹0 budget.

Introducing DeployX — a self-hosted Git-to-container deployment platform built from Linux & Docker up to a React 19 control plane.

What happens when you push code or click Deploy?
1. Express 5 verifies the GitHub webhook (raw-body HMAC SHA-256 + timingSafeEqual) and deduplicates durably in PostgreSQL (WebhookEvent UNIQUE constraint).
2. Redis + BullMQ queues the job asynchronously (202 Accepted — zero webhook timeouts).
3. An isolated BuildKit worker clones the exact commit SHA, builds a hardened non-root Alpine image (57% faster cached builds: 11.1s → 4.76s), and wipes the temp dir.
4. Runtime containers launch on an isolated Docker network with CPU/RAM/PID caps, read-only rootfs, dropped capabilities, and real log rotation (10m×3).
5. Traefik v3.6 (behind a restricted Docker Socket Proxy with POST=0/EXEC=0) routes traffic by subdomain over TLS with zero-downtime blue-green health-check cutover.
6. The React 19 dashboard streams sequence-ordered build logs live via Socket.IO (join-before-query replay prevents dropped lines on reconnect) and supports image-verified immutable rollbacks.

Real bugs I solved along the way:
- Docker Engine 29.x dropping API 1.24 (diagnosed & fixed by upgrading Traefik to v3.6)
- React 19 StrictMode double-invoking state updaters and dropping log lines
- Windows Memurai silently occupying port 6379 alongside WSL2 Docker Redis
- WSL2 forwarding Node wildcard *:4000 on IPv6 ::1 instead of IPv4 127.0.0.1

Live UI: https://deploy-x-sigma.vercel.app/login
Source Code: https://github.com/sudhanshu9199/DeployX

#DevOps #BackendEngineering #Docker #PlatformEngineering #NodeJS #TypeScript #React #PostgreSQL #SystemDesign
```

---

## 3. \$0 No-Credit-Card Live Hosting Architecture (Replaces Oracle Cloud)

Since Oracle Cloud requires a credit card, use this **100% credit-card-free \$0 stack**:

| Layer | Free Service (No Card!) | Role |
| :--- | :--- | :--- |
| **Frontend (`apps/web`)** | **Vercel Hobby** *(already live!)* | `https://deploy-x-sigma.vercel.app` |
| **PostgreSQL** | **Neon** (`neon.tech` Free) | Managed Postgres 16 (0.5 GB, no card) |
| **Redis** | **Upstash** (`upstash.com` Free) | Managed Redis for BullMQ (no card) |
| **Backend API + Socket.IO** | **Render** (`render.com` Free Web Service) | Express 5 + Socket.IO + Prisma (`NODE_ENV=production`) |
| **Docker BuildKit Engine** | **Local WSL2** (demoed via Cloudflare Tunnel during interviews) | Full isolated Docker/BuildKit + Traefik v3.6 execution |

> **Honest Engineering Note:** Free managed PaaS tiers (Vercel/Render) do not grant raw Docker daemon access for running arbitrary user containers. Therefore, the 24/7 public URL hosts the **Control Plane (Auth, Projects, History, Live Logs UI, Rollback eligibility)** while the **full BuildKit + Traefik v3.6 container runtime** is demonstrated live from WSL2 (or via a free Cloudflare Quick Tunnel during recruiter demos).

### Step-by-Step Backend Setup (Render + Neon + Upstash — \$0, No Card)

1. **Create free Neon Postgres DB** → copy `DATABASE_URL` (`postgresql://...?sslmode=require`).
2. **Create free Upstash Redis DB** → copy `REDIS_URL` (`rediss://...`).
3. **Apply Prisma migrations once** (from `services/build-engine`):
   ```powershell
   $env:DATABASE_URL="your-neon-url"
   npx prisma migrate deploy
   ```
4. **Create Render Web Service** (free tier, no card):
   - Repo: `https://github.com/sudhanshu9199/DeployX`
   - Root Directory: `services/build-engine`
   - Build Command: `npm install && npx prisma generate && npm run build`
   - Start Command: `npm run start:api`
   - Env Vars:
     - `NODE_ENV=production`
     - `DATABASE_URL=<neon-url>`
     - `REDIS_URL=<upstash-rediss-url>`
     - `ENCRYPTION_MASTER_KEY=<64-hex-random>`
     - `SESSION_SECRET=<64-hex-random>`
     - `ALLOWED_ORIGINS=https://deploy-x-sigma.vercel.app`
     - `ENABLE_DEMO_LOGIN=true` *(enables portfolio demo login cleanly in prod)*
5. **Connect Vercel Frontend to Render:**
   - In Vercel Project Settings → Environment Variables → add:
     `VITE_API_URL=https://<your-render-service>.onrender.com`
   - Trigger a Vercel redeploy.
6. **Verify from an external browser / incognito (`DX-007.4`):**
   - Open `https://deploy-x-sigma.vercel.app/login`, sign in, view Projects, open Deployments, and verify live Socket.IO status!
