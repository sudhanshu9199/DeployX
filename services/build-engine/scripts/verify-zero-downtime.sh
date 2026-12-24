#!/usr/bin/env bash
set -euo pipefail

# DX-007.2: Strengthened blue-green cutover proof.
# Verifies not just HTTP 200, but ACTUAL traffic transition from OLD containerHostname -> NEW containerHostname.
OLD="${1:-dx-app-green-verify}"
NEW="dx-app-blue-verify-$(date +%s)"
HOST="deployx-demo.localhost"
IMAGE="deployx/sudhanshu9199/deployx:da77ee7"
LOG="/tmp/zd_probe.log"
rm -f "$LOG"

OLD_HOST=""
if docker inspect "$OLD" >/dev/null 2>&1; then
  OLD_HOST=$(docker inspect -f "{{.Config.Hostname}}" "$OLD")
fi
echo "OLD_CONTAINER=$OLD OLD_HOSTNAME=$OLD_HOST"

# 1. Start continuous HTTPS probe against "/" (returns containerHostname JSON)
(
  for _ in $(seq 1 90); do
    RES=$(curl -sk --max-time 2 --resolve "${HOST}:443:127.0.0.1" -w "\n%{http_code}" "https://${HOST}/" || printf "\n000")
    CODE=$(echo "$RES" | tail -n1)
    BODY=$(echo "$RES" | head -n1)
    CID=$(echo "$BODY" | sed -n 's/.*"containerHostname":"\([^"]*\)".*/\1/p')
    echo "${CODE}|${CID:-none}" >> "$LOG"
    sleep 0.1
  done
) &
PROBE_PID=$!

sleep 1

# 2. Start new container with matching Traefik router labels
docker run -d \
  --name "$NEW" \
  --network deployx-apps \
  --cpus="0.5" --memory="128m" --memory-swap="128m" --pids-limit=64 \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges:true \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  --label traefik.enable=true \
  --label traefik.docker.network=deployx-apps \
  --label "traefik.http.routers.dx-bg-${NEW}.rule=Host(\`${HOST}\`)" \
  --label "traefik.http.routers.dx-bg-${NEW}.entrypoints=websecure" \
  --label "traefik.http.routers.dx-bg-${NEW}.tls=true" \
  --label "traefik.http.services.dx-bg-${NEW}.loadbalancer.server.port=3000" \
  --label "traefik.http.services.dx-bg-${NEW}.loadbalancer.healthcheck.path=/health" \
  --label "traefik.http.services.dx-bg-${NEW}.loadbalancer.healthcheck.interval=2s" \
  "$IMAGE" >/dev/null

NEW_HOST=$(docker inspect -f "{{.Config.Hostname}}" "$NEW")
echo "NEW_CONTAINER=$NEW NEW_HOSTNAME=$NEW_HOST"

# 3. Wait until NEW container passes Docker healthcheck
ST="starting"
for _ in $(seq 1 30); do
  ST=$(docker inspect -f "{{.State.Health.Status}}" "$NEW" 2>/dev/null || echo "starting")
  [ "$ST" = "healthy" ] && break
  sleep 0.5
done
echo "NEW_STATUS=$ST"

# 4. Wait for Traefik to discover healthy backend, then remove OLD
sleep 3
if [ -n "$OLD_HOST" ]; then
  docker rm -f "$OLD" >/dev/null
  echo "OLD_REMOVED=$OLD"
fi

# 5. Wait for probe loop and summarize ACTUAL backend shift
wait "$PROBE_PID"
TOTAL=$(wc -l < "$LOG")
OK=$(grep -c "^200|" "$LOG" || true)
FAIL=$((TOTAL - OK))
OLD_HITS=0
[ -n "$OLD_HOST" ] && OLD_HITS=$(grep -c "|${OLD_HOST}$" "$LOG" || true)
NEW_HITS=$(grep -c "|${NEW_HOST}$" "$LOG" || true)
echo "TOTAL=$TOTAL OK=$OK FAIL=$FAIL OLD_HITS=$OLD_HITS NEW_HITS=$NEW_HITS"
rm -f "$LOG"
