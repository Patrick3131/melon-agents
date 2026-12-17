# @melon/repo-checks

Shared development checks for Melon Agents and other npm workspaces. Requires Node 24.22.1 or later, npm workspaces, ESLint 10, typescript-eslint 8 and TypeScript 5.9 or 6.

## Integration

Install as a dev dependency. Set the root npm script `"check": "repo-checks"` and use this flat ESLint configuration in `eslint.config.mjs`.

```js
export { default } from "@melon/repo-checks/eslint";
```

The preset includes recommended TypeScript rules, one Eve tool per file, generated directory exclusions and restrictions on direct `process.env` reads. Use `config.ts` or `*.config.ts` for production settings. Scripts and tests are exempt.

Add a test in `deployment/tests/workspaces.test.ts` so standalone test runs also validate the repository.

```ts
import test from "node:test";
import { resolve } from "node:path";
import { workspaceChecks } from "@melon/repo-checks";

const checks = workspaceChecks(resolve(import.meta.dirname, "../.."), {
  sharedTools: ["packages/runtime"],
  generated: ["evals/installed/**", "agent/extensions/**"],
});
test("workspace boundaries and tool ownership", checks.checkAll);
```

The scanner reads root workspace globs, package manifests and production imports. It checks public exports, agent isolation, allowed deployment dependencies, tool ownership and agent IDs in shared code. Paths use forward slashes. `generated` globs are relative to each workspace. The optional `packageDependencies` map allowlists dependencies by workspace folder. See `index.d.mts` for options and the Melon Agents boundary test for its staged backend exceptions.

## Commands

- `npm run check` runs the consuming repository's required lint, typecheck, test and build scripts in order. It stops on failure and then lists installed Eve evaluations on success. Set up CI to run `npm ci` and `npm run check` on pull requests and pushes to main.
- `repo-checks evals` calls the eval script in `apps/backend` with `--list`. Each backend stages its own installed agents. Discovery makes no live model calls.
- `repo-checks verify-agent <id>` is for standalone Melon Agents packages. It builds with Turbo, packs and installs into a temporary consumer, checks the README, license, types, example, CLI and Eve entry point, then removes the temporary directory. This needs npm registry access. Run repository-specific integration fixtures separately.

## Update a local consumer

Bump the package version for each new archive. From Melon Agents run `npm pack -w @melon/repo-checks --pack-destination <consumer-path>/vendor`. In the consuming repository run `npm install -D ./vendor/melon-repo-checks-<version>.tgz` and `npm run check`. Include the archive, manifest and lockfile together so CI can install the package independently.
