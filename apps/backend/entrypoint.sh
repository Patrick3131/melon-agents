#!/bin/sh
set -eu
if [ "${MELON_WORLD:-local}" = postgres ]; then
  : "${WORKFLOW_POSTGRES_URL:?Set the PostgreSQL connection URL}"
  node /app/node_modules/@workflow/world-postgres/bin/setup.js
fi
exec /app/node_modules/.bin/eve start --host 0.0.0.0 --port 3211
