import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { rules } from "@melon/agent-standards/rules";
import { policy } from "./plan.mjs";

const guide = [
  "# Focused testing",
  "",
  "Generated from `@melon/agent-standards` and [repository policy](checks.config.json). Regenerate with `npm run check:guide -- --write`.",
  "",
  "Start with the smallest check that reproduces the failure. Cover decisions and boundaries we own. Use local fixtures for external services.",
  "",
  "- Run one case with `npm run check:case -- <file.test.ts> '<name pattern>'`. Empty selections fail.",
  "- Run owner checks with `npm run check -- --agent <id>` or include consumers with `npm run check -- --package <folder>`.",
  "- Preview impact with `npm run check -- --changed --plan`. Remove `--plan` to execute. The default compares the working tree including untracked files to HEAD. Use `--base origin/main` for branch changes and `npm run --silent check -- --changed --plan --json` for automation.",
  "- Check independence with `npm run check -- --changed --isolate`. CI repeats each changed agent or shared-package test file and its top-level cases in fresh processes.",
  "- Run structural checks with `npm run standards`, optionally with `-- --agent <id>`.",
  "- Run `npm run check` for full verification. Discovery lists cases without measuring model quality. Run live evaluations only with explicit approval.",
  "- Run `npm exec -- agent-standards host <id>` for host inspection or `npm exec -- agent-standards evals <id>` for discovery.",
  "",
  "## Continuous integration",
  "",
  "Pull requests compare with the base commit. Main compares with its last successful push. Unknown baselines, shared changes and policy edits run full verification. Use the manual Checks workflow to force a full run. Preview committed changes with `npm run check:ci -- --base <sha> --plan`.",
  "",
  "Documentation-only changes on these paths check local links before installing dependencies.",
  ...policy.ci.docs.map((pattern) => "- `" + pattern + "`"),
  "",
  "These paths qualify for focused verification when all selected tasks are supported. Configured integration gates run for matching paths and during full CI.",
  ...policy.ci.focused.map((pattern) => "- `" + pattern + "`"),
  "",
  "## Review questions",
  "",
  ...rules.filter((r) => r.question).map((r) => "- " + r.question),
  "",
  "## Standards",
  "",
  ...rules.map((r) => "- **" + r.id + "** (" + r.enforcement + ") " + r.requirement),
  "",
  "## Selection",
  "",
  "Matching routes combine. Unknown paths or an unreadable comparison require full verification. Owner lint, types and tests run together. Registration and access changes can require additional fixtures.",
  "",
  ...policy.routes.map(
    (r) =>
      "- **" + r.id + "** adds " + r.add.join(", ") + (r.unlessFact ? " unless " + r.unlessFact : "") + ".",
  ),
  "",
].join("\n");
if (process.argv.includes("--write")) writeFileSync("TESTING.md", guide);
else
  assert.equal(
    readFileSync("TESTING.md", "utf8"),
    guide,
    "Regenerate TESTING.md with npm run check:guide -- --write",
  );
