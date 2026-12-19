# Focused testing

Generated from `@melon/agent-standards` and [repository policy](checks.config.json). Regenerate with `npm run check:guide -- --write`.

Start with the smallest check that reproduces the failure. Cover decisions and boundaries we own. Use local fixtures for external services.

- Run one case with `npm run check:case -- <file.test.ts> '<name pattern>'`. Empty selections fail.
- Run owner checks with `npm run check -- --agent <id>` or include consumers with `npm run check -- --package <folder>`.
- Preview impact with `npm run check -- --changed --plan`. Remove `--plan` to execute. The default compares the working tree including untracked files to HEAD. Use `--base origin/main` for branch changes and `npm run --silent check -- --changed --plan --json` for automation.
- Check independence with `npm run check -- --changed --isolate`. CI repeats each changed agent or shared-package test file and its top-level cases in fresh processes.
- Run structural checks with `npm run standards`, optionally with `-- --agent <id>`.
- Run `npm run check` for full verification. Discovery lists cases without measuring model quality. Run live evaluations only with explicit approval.
- Run `npm exec -- agent-standards host <id>` for host inspection or `npm exec -- agent-standards evals <id>` for discovery.

## Continuous integration

Pull requests compare with the base commit. Main compares with its last successful push. Unknown baselines, shared changes and policy edits run full verification. Use the manual Checks workflow to force a full run. Preview committed changes with `npm run check:ci -- --base <sha> --plan`.

Documentation-only changes on these paths check local links before installing dependencies.
- `README.md`
- `packages/README.md`
- `packages/*/README.md`
- `CONTRIBUTING.md`

These paths qualify for focused verification when all selected tasks are supported. Configured integration gates run for matching paths and during full CI.
- `agents/*/agent/lib/**`
- `agents/*/tests/**/*.test.ts`
- `agents/*/agent/**/instructions.ts`
- `agents/*/evals/**`
- `agents/*/host/eve/evals/**`
- `agents/*/agent/tools/**`
- `agents/*/agent/subagents/**/tools/**`

## Review questions

- Which change to our code would break this assertion, and what outcome would a user observe?
- What additional failure can only this layer detect?
- Would a fluent but incorrect answer fail? Would a different valid approach pass?
- How is access to live services prevented if a stub does not match?
- Did the assertion exercise the real behavior or did a stub replace it?

## Standards

- **agent.layout** (static) Each hosted product owns its root configuration, product definition, extension entry and example. Resolve extension source from the package manifest.
- **config.environment** (lint) Read environment variables in the owning configuration module.
- **tools.single** (lint) Declare at most one Eve tool per file.
- **tools.owner** (static) Register tools in the owning role or a designated shared tools package.
- **imports.public** (static) Use public workspace exports and limit sibling agent dependencies to declared public subagent exports.
- **tests.independent** (execution) Each changed test must run alone and alongside its neighbors with controlled fixtures.
- **tests.product** (review) Protect a failure the consuming project can introduce.
- **tests.layer** (review) Use the cheapest reliable layer. Justify overlapping coverage by a distinct failure.
- **evals.outcome** (review) Grade behavior against explicit evidence and an expected outcome.
- **extension.mount** (static) Provide exactly one host adapter with a unique mount name for each hosted extension.
- **evals.safety** (review) Use isolated storage, fixture credentials and local services. Deny external calls and production stub permissions.
- **tests.evidence** (review) Report which Melon behavior actually ran. Distinguish discovery, scripted actions and live judgments.

## Selection

Matching routes combine. Unknown paths or an unreadable comparison require full verification. Owner lint, types and tests run together. Registration and access changes can require additional fixtures.

- **agent.registration** adds standards.registration, tests.boundaries, tests.catalog, eve.inspectMount.
- **agent.contributions** adds eve.inspectMount, tests.catalog, tests.access.
- **agent.workflow** adds smoke.workflow.
- **agent.config** adds tests.configAccess.
- **agent.judgment** adds evals.discoverOwner, evals.recommend.
- **workflow.directive** adds smoke.workflow.
- **case.isolation** adds tests.isolatedChanged.
- **agent.schedule** adds tests.scheduleAccess.
- **docs** adds docs.links.
- **agent.slack** adds tests.access, smoke.signedSlack.
- **agent.standalone** adds verify.standalone.
- **backend.deployment** adds tests.backend, tests.deploymentConsumers.
- **registration.shared** adds standards.registration, tests.boundaries, tests.catalog, eve.inspectMount.
- **agent.view** adds tests.view.
- **global** adds full.
- **dependency.lock** adds full unless onlyNewWorkspaceAndLink.
- **host.selection** adds tests.boundaries, tests.selectedHost.
- **slack.authorization** adds tests.access, smoke.signedSlack.
- **dashboard** adds tests.view.
- **shared.slack** adds smoke.signedSlack.
- **shared.workflow** adds smoke.workflow.
- **registration.uncertain** adds full.
- **registration.dependencies** adds full unless onlyNewWorkspaceAndLink.
