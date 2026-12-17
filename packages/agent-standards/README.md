# @melon/agent-standards

Reusable ESLint rules, structural checks and [testing standards](rules.json) for Eve workspace agents. Install the package as a development dependency alongside ESLint, TypeScript and typescript-eslint.

Re-export the preset in `eslint.config.mjs`.

```js
export { default } from "@melon/agent-standards/eslint";
```

Use the checks from your own Node tests. Configure shared tool folders and permitted workspace dependencies in the consuming repository.

```js
import { workspaceChecks } from "@melon/agent-standards";
const checks = workspaceChecks(process.cwd(), { sharedTools: ["packages/runtime"] });
checks.checkAll(); // use checks.checkOwner("agents/example") to limit the scan
checks.checkLayout("agents/example");
checks.checkMounts();
```

## Guidance files

Run `agent-standards guidance-length` from the consuming repository or import `checkGuidance` from `@melon/agent-standards/guidance`. Each AGENTS.md and CONTEXT.md may have up to 75 physical lines. The runner checks tracked and non-ignored untracked files, or walks an archive without node_modules.

## Verification CLI

Use Node 24.22.1 or later with npm workspaces, Turbo and tsx. Add these root scripts and give each agent its own `lint`, `typecheck` and `test` scripts.

```json
{
  "check": "agent-standards check",
  "check:ci": "agent-standards ci",
  "check:case": "agent-standards case",
  "check:guide": "agent-standards guide",
  "standards": "agent-standards lint"
}
```

Run `npm run check -- --agent <id>` or preview a change with `npm run check -- --changed --plan`. For CI, pass a verified ancestor to `npm run check:ci -- --base <sha>`. Missing or ambiguous comparisons run full verification. Use `npm run check:guide -- --write` to generate TESTING.md. Check it for drift with `npm run check:guide`.

[Defaults](runner/defaults.json) cover workspace selection, isolated tests, review questions and CI. The CLI loads `checks.config.json` from the consuming root. Routes append to the defaults. Arrays replace defaults in other fields. A minimal configuration can use the following shape.

```json
{
  "schemaVersion": 1,
  "boundaries": { "sharedTools": ["packages/runtime"] },
  "full": ["lint", "typecheck", "test", "build", "check:evals"]
}
```

Each full step is a root npm script. Keep `check:evals` discovery-only. Configure `eve.stage` with a local module that stages a selected host or `eve.command` with Node arguments for a host wrapper running in apps/backend. The wrapper receives Eve CLI arguments and emits JSON. Use `agent-standards host <id>` and `agent-standards evals <id>` to verify the integration. A custom `eve.host` may prepare a disposable installation.

The package exports `./planner`, `./eve`, `./rules` and `./eslint`. Keep deployment wiring, integration credentials, build scripts and standalone package verification in the consumer.
