FROM node:24.22.1-slim AS manifests
WORKDIR /app
RUN --mount=type=bind,source=.,target=/source,readonly \
    cd /source && for manifest in deployment/package.json apps/*/package.json agents/*/package.json packages/*/package.json; do \
      mkdir -p "/app/$(dirname "$manifest")" && cp "$manifest" "/app/$manifest"; \
    done

FROM node:24.22.1-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY --from=manifests /app/ ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
ENV NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json ./

FROM dependencies AS runtime-dependencies
COPY packages/host/runtime-dependencies.mjs ./
RUN node runtime-dependencies.mjs apps/backend

FROM dependencies AS backend-build
ARG MELON_WORLD=local
ENV MELON_WORLD=${MELON_WORLD:-local}
COPY apps/backend/ apps/backend/
COPY packages/agent-contract/ packages/agent-contract/
COPY packages/agent-runtime/ packages/agent-runtime/
COPY packages/tool-providers/ packages/tool-providers/
COPY deployment/agents.config.ts deployment/
COPY agents/ agents/
WORKDIR /app/apps/backend
RUN --mount=type=tmpfs,target=/tmp npm run build && mkdir -p .eve/.workflow-data

FROM node:24.22.1-slim AS backend
ARG MELON_WORLD=local
ENV MELON_WORLD=${MELON_WORLD:-local} WORKFLOW_LOCAL_BASE_URL=http://127.0.0.1:3211
WORKDIR /app
COPY --from=runtime-dependencies /runtime/ ./
# The compiled server resolves agent-owned scripts and assets at runtime.
COPY agents/ agents/
COPY packages/agent-contract/ packages/agent-contract/
COPY packages/agent-runtime/ packages/agent-runtime/
COPY packages/tool-providers/ packages/tool-providers/
COPY deployment/entrypoint.sh deployment/
WORKDIR /app/apps/backend
COPY apps/backend/package.json ./
COPY apps/backend/scripts/ scripts/
COPY apps/backend/agent/ agent/
COPY --from=backend-build /app/apps/backend/.output/ .output/
COPY --from=backend-build --chown=node:node /app/apps/backend/.eve/ .eve/
USER node
CMD ["sh", "/app/deployment/entrypoint.sh"]

FROM dependencies AS dashboard-build
COPY apps/dashboard/ apps/dashboard/
COPY packages/dashboard/ packages/dashboard/
COPY packages/agent-contract/ packages/agent-contract/
COPY deployment/agent-views.config.ts deployment/
COPY agents/brand-partner/dashboard/ agents/brand-partner/dashboard/
COPY agents/brand-partner/contracts/ agents/brand-partner/contracts/
COPY agents/ad-destination-audit/dashboard/ agents/ad-destination-audit/dashboard/
WORKDIR /app/apps/dashboard
RUN MELON_STANDALONE=1 npm run build

FROM node:24.22.1-slim AS dashboard
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production PORT=3210
COPY --from=dashboard-build --chown=node:node /app/apps/dashboard/.next/standalone/ ./
WORKDIR /app/apps/dashboard
COPY --from=dashboard-build /app/apps/dashboard/.next/static/ .next/static/
USER node
CMD ["sh", "-c", "HOSTNAME=0.0.0.0 exec node server.js"]
