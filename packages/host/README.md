# Melon host

Run `npm pack ./packages/host` in the Melon Agents checkout. The package ships the tracked backend and dashboard sources without any agent registrations. Configure the consuming project in `deployment/agents.config.ts` and export a client-safe `agentViews` map from `deployment/agent-views.config.ts`.

Use `melon-host` in the consumer’s npm prepare script. Keep the generated `apps/`, `tsconfig.base.json` and `scripts/agents/stage-check.mjs` out of source control. Build the agent extensions before running the host applications. The two apps run their original npm scripts from the generated directories.

Use `NODE_OPTIONS=--import=tsx` for backend builds and host inspection when installing the TypeScript runtime from npm archives. Install `tsx` and supply matching versions of the Melon workspace dependencies in the consumer. Repack the host when either application changes. Packing checks the app dependency versions against the host manifest.
