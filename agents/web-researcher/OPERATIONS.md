# Installation and checks

Build with `npm run build -w @melon/web-researcher` before packaging. Install the package and register the installation exported from `@melon/web-researcher/host` in the deployment config. From version 0.1.22, `@melon/host` stages [the research mount](host/eve/agent/extensions/research.ts) directly from the package. Keep the mount name aligned with config.ts.

Configure the host model and the existing Melon Data discovery and crawl providers. Check that the dashboard lists enabled tools and that an owner can ask a follow-up about a saved page. Access is limited to authenticated dashboard conversations for this installation.

Run `npm run typecheck -w @melon/web-researcher` and `node --import tsx --test deployment/tests/boundaries.test.ts packages/agent-runtime/tests/web-access.test.ts`. After changing delegated behavior, run the signed monitor and tracker fixtures and Studio's project checks.
