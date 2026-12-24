#!/usr/bin/env bash
set -euo pipefail

OLD="${1:-dx-app-green-verify}"
NEW="dx-app-blue-verify"
HOST="deployx-demo.localhost"
IMAGE="deployx/sudhanshu9199/deployx:da77ee7"
LOG="/tmp/zd_probe_v2.log"
rm -f "$LOG"

# Verify old container exists and capture its hostname before cutover
OLD_HOST=$(docker inspect -f "{{.Config.Hostname}}" "$OLD" 2>/dev/null || echo "")
if [ -z "$OLD_HOST" ]; then
  echo "ERROR: Old container '$OLD' not found. Pass an active container name serving ${HOST}."
  exit 1
fi
echo "OLD_CONTAINER=$OLD HOSTNAME=$OLD_HOST"

# 1. Start continuous HTTPS probe hitting "/" so we record BOTH HTTP code AND serving containerHostname
(
  for _ in $(seq 1 100); do
    OUT=$(curl -sk --max-time 2 --resolve "${HOST}:443:127.0.0.1" -w "\n%{http_code}" "https://${HOST}/" || printf "\n000")
    CODE=$(echo "$OUT" | tail -n1)
    BODY=$(echo "$OUT" | head -n1)
    SERVED=$(echo "$BODY" | grep -o '"containerHostname":"[^"]*"' | cut -d'"' -f4 || echo "none")
    echo "${CODE}|${SERVED}" >> "$LOG"
    sleep 0.1
  done
) &
PROBE_PID=$!

sleep 1

# 2. Start new container with matching Traefik router labels
docker rm -f "$NEW" >/dev/null 2>&1 || true
docker run -d \
  --name "$NEW" \
  --network deployx-apps \
  --cpus="0.5" --memory="128m" --memory-swap="128m" --pids-limit=64 \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges:true \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  --label traefik.enable=true \
  --label traefik.docker.network=deployx-apps \
  --label "traefik.http.routers.dx-zd-new.rule=Host(\`${HOST}\`)" \
  --label traefik.http.routers.dx-zd-new.entrypoints=websecure \
  --label traefik.http.routers.dx-zd-new.tls=true \
  --label traefik.http.services.dx-zd-new.loadbalancer.server.port=3000 \
  --label traefik.http.services.dx-zd-new.loadbalancer.healthcheck.path=/health \
  --label traefik.http.services.dx-zd-new.loadbalancer.healthcheck.interval=2s \
  "$IMAGE" >/dev/null

NEW_HOST=$(docker inspect -f "{{.Config.Hostname}}" "$NEW")
echo "NEW_CONTAINER=$NEW HOSTNAME=$NEW_HOST"

# 3. Wait until new container passes Docker healthcheck
ST="starting"
for _ in $(seq 1 30); do
  ST=$(docker inspect -f "{{.State.Health.Status}}" "$NEW" 2>/dev/null || echo "starting")
  [ "$ST" = "healthy" ] && break
  sleep 0.5
done
echo "NEW_HEALTH=$ST"

# 4. Let Traefik register healthy new backend, then remove old container
sleep 2
docker rm -f "$OLD" >/dev/null
echo "OLD_REMOVED=$OLD"

# 5. Wait for probe loop to finish & verify BOTH zero errors AND real traffic shift
wait "$PROBE_PID"
TOTAL=$(wc -l < "$LOG")
OK=$(grep -c "^200|" "$LOG" || true)
FAIL=$((TOTAL - OK))
OLD_HITS=$(grep -c "|${OLD_HOST}$" "$LOG" || true)
NEW_HITS=$(grep -c "|${NEW_HOST}$" "$LOG" || true)
echo "TOTAL=$TOTAL OK=$OK FAIL=$FAIL OLD_HITS=$OLD_HITS NEW_HITS=$NEW_HITS"
rm -f "$LOG"
