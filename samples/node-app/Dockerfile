# syntax=docker/dockerfile:1

# ---- Stage 1: Builder ----
# Prepares clean application files (and production deps if added later)
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
COPY src ./src

# ---- Stage 2: Production Runtime ----
# Minimal Alpine Linux image with only what is needed to run the app
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Copy only built/runtime artifacts owned by non-root 'node' user
COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/src ./src

# Security: never run application code as root inside a container
USER node

EXPOSE 3000

# Built-in health check so Docker knows if the app is truly ready
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Exec form ensures Node receives SIGTERM directly for graceful shutdown
CMD ["node", "src/server.js"]
