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

Import `rules` from `@melon/agent-standards/rules` for review prompts and guidance. The consuming repository owns its commands, change detection, case isolation, builds, evaluations and CI.
