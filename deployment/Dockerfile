FROM node:24.22.1-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=bind,source=.,target=/source,readonly \
    cd /source && for manifest in deployment/package.json apps/*/package.json agents/*/package.json packages/*/package.json; do \
      mkdir -p "/app/$(dirname "$manifest")" && cp "$manifest" "/app/$manifest"; \
    done
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1

FROM dependencies AS backend
ARG MELON_WORLD=local
ENV MELON_WORLD=${MELON_WORLD:-local}
WORKDIR /app/apps/backend
RUN npm run build && mkdir -p .eve/.workflow-data && chown -R node:node .eve
USER node
ENV WORKFLOW_LOCAL_BASE_URL=http://127.0.0.1:3211
CMD ["sh", "/app/deployment/entrypoint.sh"]

FROM dependencies AS dashboard
WORKDIR /app/apps/dashboard
RUN npm run build && chown -R node:node .next
USER node
CMD ["node","../../node_modules/next/dist/bin/next","start","-H","0.0.0.0","-p","3210"]
