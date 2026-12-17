import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { rules } from "@melon/agent-standards/rules";
import { policy } from "./plan.mjs";

const guide = [
  "# Focused testing",
  "",
  "Generated from [agent standards](packages/agent-standards/rules.json) and [repository policy](checks.config.json). Regenerate with `node scripts/check/guide.mjs --write`.",
  "",
  "Start with the smallest check that reproduces the failure. Cover decisions and boundaries we own. Use local fixtures for external services.",
  "",
  "- Run one case with `npm run check:case -- <file.test.ts> '<name pattern>'`. Empty selections fail.",
  "- Run owner checks with `npm run check -- --agent <id>` or include consumers with `npm run check -- --package <folder>`.",
  "- Preview impact with `npm run check -- --changed --plan`. Remove `--plan` to execute. The default compares the working tree including untracked files to HEAD. Use `--base origin/main` for branch changes and `npm run --silent check -- --changed --plan --json` for automation.",
  "- Check independence with `npm run check -- --changed --isolate`. CI repeats each changed agent or shared-package test file and its top-level cases in fresh processes.",
  "- Run structural checks with `npm run standards`, optionally with `-- --agent <id>`.",
  "- Run `npm run check` for full verification. CI retains full checks and records proposed scopes. Discovery lists cases without measuring model quality. Run live evaluations only with explicit approval.",
  "- Run `npm run check:host -- <id>` for isolated Eve inspection and `npm run check:benchmark` for scaling measurements.",
  "",
  "## CI rollout",
  "",
  "Full verification stays on for main and is the default for pull requests. Compare recorded plans with actual failures before setting the repository variable FOCUSED_CHECKS_VALIDATED to true. Clear it immediately if a required check is missed. Only owner checks on the following paths are eligible, and any extra integration task keeps verification broad.",
  "",
  ...policy.focusedPullRequestPaths.map((pattern) => "- `" + pattern + "`"),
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
    "Regenerate TESTING.md with node scripts/check/guide.mjs --write",
  );
