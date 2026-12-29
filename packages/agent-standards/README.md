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

Tool declarations need a non-empty description. Host inspection also checks dynamic slots and declared callers without invoking privileged resolvers. Compare each role’s authorized tool set with the catalog in your installation tests.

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

## Role definitions

Run `agent-standards definitions` to validate all roles and teams. Use `--write` to refresh generated JSON after editing the [source Markdown](../agent-scaffold/README.md#create-a-role-or-team). Actual standards, check and CI runs enforce this before task selection can skip a role. Planning alone does not run checks.

- Each direct folder in `agents/`, each specialist folder in the Eve extension or standalone subagents directory, and each direct folder in `teams/` is checked. An existing parent never exempts a new child.
- Agent sections in order are Mission, Responsibilities, Collaboration, Boundaries, What good looks like and References. Team sections are Mission, Objectives, Collaboration and References. Use nonempty headings and content. Unfinished sections, broken local reference links, duplicate or unknown members and stale generated files fail.
- In the role's References section link `[worked cases](references/good.md)`. Include `## Example` and `## Contrast` with `### Input` and `### Expected` under each. Give distinct inputs with observable outcomes. The outcomes may match. Additional notes are welcome. Use anonymized examples and keep actual correspondence and mutable lessons out of source control.
- On adoption list only preexisting role folders in `legacy-agents.json` as an array of exact repository-relative paths. Each missing definition warns. A migrated or deleted role must leave the list. CI preflight rejects additions against a verified baseline that already has the list. Retain the empty array after migration.
- A scaffold package declaring `"agentSamples": "message"` generates `examples/input.json` and `examples/contrast.json` from its two worked inputs. Leave the field absent for custom input schemas.
- Generated team directories contain only member IDs, names and descriptions in stable order. Membership cannot authorize tools. Structural checks cannot verify role quality or runtime access.

A specialist mounting an existing role may use `agent.source.json` instead of a second `agent.md`. Set `source` to a top-level role path such as `agents/directory` or to a direct dependency pinned to a tarball under `vendor/` containing `package/agent.md` and its linked references, including `package/references/good.md`. An optional `name` changes the mount label. The generated JSON is checked before install. The host still supplies tools, authorization and any required skills.
