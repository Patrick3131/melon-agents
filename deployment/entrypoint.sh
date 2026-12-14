#!/bin/sh
set -eu
if [ "${MELON_WORLD:-local}" = postgres ]; then
  : "${WORKFLOW_POSTGRES_URL:?Set the PostgreSQL connection URL or rebuild for local storage}"
  node /app/node_modules/@workflow/world-postgres/bin/setup.js
elif [ -n "${WORKFLOW_POSTGRES_URL:-}" ]; then
  echo "Run docker compose up --build to switch to PostgreSQL." >&2
  exit 1
fi
exec node --import ./scripts/internal-key.mjs /app/node_modules/eve/bin/eve.js start --host 0.0.0.0 --port 3211
