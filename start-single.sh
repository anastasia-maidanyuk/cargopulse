#!/usr/bin/env bash
# Starts the API and the web app in one container (Dockerfile target "app").
# If either process stops, the container stops too, so the host restarts it as a whole.
set -euo pipefail

# On Render the public address of the service is known only at run time
export CLIENT_URL="${CLIENT_URL:-${RENDER_EXTERNAL_URL:-http://localhost:3000}}"
WEB_PORT="${PORT:-3000}"

node dist/db/migrate.js
node dist/db/seed.js || true

PORT=4000 node dist/index.js &
(cd web && PORT="$WEB_PORT" HOSTNAME=0.0.0.0 NODE_ENV=production node server.js) &

wait -n
exit 1
