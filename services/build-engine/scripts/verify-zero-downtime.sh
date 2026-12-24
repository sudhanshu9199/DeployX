#!/usr/bin/env bash
set -euo pipefail

OLD="${1:-dx-app-vca3w71qt3gl}"
NEW="dx-app-green-verify"
HOST="deployx-demo.localhost"
IMAGE="deployx/sudhanshu9199/deployx:da77ee7"
LOG="/tmp/zd_probe.log"
rm -f "$LOG"

# 1. Start continuous HTTPS probe every 100ms in background
(
  for _ in $(seq 1 90); do
    CODE=$(curl -sk -o /dev/null -w "%{http_code}" --max-time 2 --resolve "${HOST}:443:127.0.0.1" "https://${HOST}/health" || echo "000")
    echo "$CODE" >> "$LOG"
    sleep 0.1
  done
) &
PROBE_PID=$!

sleep 1

# 2. Start new green container with matching Traefik router labels
docker rm -f "$NEW" >/dev/null 2>&1 || true
docker run -d \
  --name "$NEW" \
  --network deployx-apps \
  --cpus="0.5" --memory="128m" --memory-swap="128m" --pids-limit=64 \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges:true \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  --label traefik.enable=true \
  --label traefik.docker.network=deployx-apps \
  --label "traefik.http.routers.dx-zd.rule=Host(\`${HOST}\`)" \
  --label traefik.http.routers.dx-zd.entrypoints=websecure \
  --label traefik.http.routers.dx-zd.tls=true \
  --label traefik.http.services.dx-zd.loadbalancer.server.port=3000 \
  --label traefik.http.services.dx-zd.loadbalancer.healthcheck.path=/health \
  --label traefik.http.services.dx-zd.loadbalancer.healthcheck.interval=2s \
  "$IMAGE" >/dev/null

# 3. Wait until green container passes Docker healthcheck
ST="starting"
for _ in $(seq 1 30); do
  ST=$(docker inspect -f "{{.State.Health.Status}}" "$NEW" 2>/dev/null || echo "starting")
  [ "$ST" = "healthy" ] && break
  sleep 0.5
done
echo "GREEN_STATUS=$ST"

# 4. Wait for Traefik to discover healthy backend, then stop old container
sleep 2
if docker inspect "$OLD" >/dev/null 2>&1; then
  docker rm -f "$OLD" >/dev/null
  echo "OLD_REMOVED=$OLD"
fi

# 5. Wait for probe loop to finish and summarize
wait "$PROBE_PID"
TOTAL=$(wc -l < "$LOG")
OK=$(grep -c "^200$" "$LOG" || true)
FAIL=$((TOTAL - OK))
echo "TOTAL=$TOTAL OK=$OK FAIL=$FAIL"
rm -f "$LOG"
