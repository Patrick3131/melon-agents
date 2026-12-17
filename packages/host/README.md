# Melon host

Run `npm pack ./packages/host` in the Melon Agents checkout. The package ships the tracked backend and dashboard sources without agent registrations. Packing verifies that dependency versions match both applications.

Install the archive, the matching Melon dependencies and tsx in the consumer. Register agents in `deployment/agents.config.ts` and export a client-safe `agentViews` map from `deployment/agent-views.config.ts`. Keep server credentials out of client code.

Use `melon-host prepare` as the npm prepare script. Ignore the generated `.melon/` and `tsconfig.base.json`. Build the agent extensions before running `melon-host dev`, `melon-host build` or `melon-host eval --list`. Local development uses PORT 3211 and DASHBOARD_PORT 3210 by default. Eve history defaults to the consumer’s `.eve/.workflow-data`. Override it with WORKFLOW_LOCAL_DATA_DIR.

For focused host inspection, configure the standards runner with `eve.stage` set to `.melon/backend/scripts/inspect.mjs` and run it with `NODE_OPTIONS=--import=tsx`.
