# DeployX — 2027 Resume Bullets & \$0 Live Link Guide

## 1. Resume-Ready Project Summary (ATS-Friendly)

**DeployX — Self-Hosted PaaS & Container Deployment Engine**  
*TypeScript, Node.js 22, React 19, Vite, Tailwind CSS, PostgreSQL, Prisma, Redis, BullMQ, Docker/BuildKit, Traefik v3.6, Socket.IO, Vitest* · [GitHub](https://github.com/sudhanshu9199/DeployX)

- Architected an asynchronous Git-to-container deployment platform (mini Vercel/Render) separating a hardened **Express 5 API**, **Redis/BullMQ** queue (`concurrency: 1`), and isolated **BuildKit** worker to eliminate synchronous webhook timeouts.
- Reduced repeat Docker build latency by **57%** (`11.1s → 4.76s` via BuildKit layer caching) while enforcing exact-commit reproducible builds (`git clone --no-checkout --filter=blob:none`), POSIX process-group timeouts, and guaranteed workspace cleanup.
- Engineered defense-in-depth security: raw-body HMAC SHA-256 webhook verification (`timingSafeEqual`), durable PostgreSQL `WebhookEvent` deduplication (`UNIQUE`), **AES-256-GCM** encrypted env vars with `keyVersion` rotation, HTTP-only cookie + **CSRF** protection, and a read-only **Docker Socket Proxy** (`POST=0`, `EXEC=0`) in front of **Traefik v3.6**.
- Enforced cross-project active deployment integrity at the database engine level via a **PostgreSQL composite foreign key** (`Project(id, activeDeploymentId) → Deployment(projectId, id)`) and atomic promotion transactions.
- Built a responsive **React 19 + Tailwind + shadcn/ui** control plane (`115.5 kB` gzipped) featuring live sequence-ordered **Socket.IO** build logs (join-before-query `seq > lastSeq` backfill eliminating reconnect gaps), image-verified immutable rollbacks, and **zero-downtime blue-green cutover (`90/90` HTTPS `200 OK`, `0` failed requests)**.

---

## 2. \$0 Live Public Link Guide (Zero Investment)

### Option A — Instant \$0 Live Demo (Cloudflare Quick Tunnel)
Ideal for sharing a live link during interviews or recruiter calls with **zero credit card, zero domain purchase**:

1. Keep your stack running (`redis`, `postgres`, `socket-proxy`, `traefik`, `start:api`, `start:worker`, `apps/web`).
2. Install `cloudflared` (free) inside Ubuntu WSL2 or Windows:
   ```bash
   curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared
   ```
3. Expose the React dashboard over a **real public HTTPS URL** (`https://<random>.trycloudflare.com`):
   ```bash
   cloudflared tunnel --url http://localhost:5173
   ```
   *(Add that tunnel origin to `ALLOWED_ORIGINS` in `.env` so CSRF Origin checks pass cleanly!)*

### Option B — Always-On 24/7 \$0 Cloud Deployment (Production Split)
Best for a **permanent resume link** that stays online even when your laptop is off:

1. **Frontend (`apps/web`) — Free Forever:**
   - Connect `sudhanshu9199/DeployX` to **Cloudflare Pages** or **Vercel Hobby** (Root directory: `apps/web`, Build command: `npm run build`, Output: `dist`).
2. **Backend + Docker Engine + Traefik + Let's Encrypt — Free Forever:**
   - Provision an **Oracle Cloud Always Free** Ubuntu VM (up to 4 ARM OCPUs, 24 GB RAM, \$0/mo).
   - Clone `DeployX`, create `.env` with strong `ENCRYPTION_MASTER_KEY`, `SESSION_SECRET`, `ALLOWED_ORIGINS=https://<your-pages-url>`, and `ACME_EMAIL`.
   - Uncomment the **Let's Encrypt ACME** lines in `docker-compose.yml` to get automatic public HTTPS certificates!
   - Point a free subdomain (e.g., DuckDNS or GitHub Student Pack domain) at the VM's IP and run `docker compose up -d`.

---

## 3. Ready-to-Post LinkedIn Announcement (`DX-007.6`)

> 🚀 I just finished building **DeployX** — my own self-hosted PaaS (mini Vercel/Render) that turns a GitHub push into a live HTTPS container!
>
> Instead of stopping at a CRUD portfolio app, I went deep into **backend & DevOps infrastructure** on a **₹0 / $0 budget**:
>
> ✅ **Async Build Engine:** Express 5 + Redis/BullMQ (`concurrency: 1`) + BuildKit caching (**57% faster** repeat builds: `11.1s → 4.76s`)  
> ✅ **Defense-in-Depth Security:** Raw-body HMAC SHA-256 webhooks (`timingSafeEqual`), durable PostgreSQL `WebhookEvent` deduplication, AES-256-GCM secrets with `keyVersion` rotation, HTTP-only cookie + CSRF protection, and a read-only **Docker Socket Proxy** (`POST=0`, `EXEC=0`) in front of **Traefik v3.6**  
> ✅ **Zero-Downtime Cutover:** Verified live blue-green container switching (`100%` HTTP 200 availability, `0` failed requests)  
> ✅ **Control Plane UI:** React 19 + TypeScript + Tailwind v4 + shadcn/ui (`115.5 kB` gzip) with live sequence-ordered **Socket.IO** logs (join-before-query `seq > lastSeq` backfill eliminating reconnect race conditions) and image-verified immutable rollbacks
>
> 🔗 GitHub: https://github.com/sudhanshu9199/DeployX  
> 🌐 Live Demo: *(paste your Option B URL once deployed)*
>
> Open to **Junior SDE / Backend / Platform Engineering** opportunities! Would love feedback from the community.
>
> #SoftwareEngineering #DevOps #Docker #TypeScript #React #PostgreSQL #Redis #BuildInPublic
