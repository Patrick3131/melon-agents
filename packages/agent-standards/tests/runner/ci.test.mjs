import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ciJobs, plan, workspaces } from "../../runner/plan.mjs";
import { comparison, docsOnly, checkLinks } from "../../runner/preflight.mjs";
import { roleFiles } from "../../../agent-scaffold/index.ts";

const work = workspaces();
function selection(...files) {
  return ciJobs(files, plan({ files, work })).map((j) => j.task);
}

test("ordinary agent logic skips application builds, Slack and unrelated installation checks", () => {
  assert.deepEqual(selection("agents/linkedin-competitor-tracker/agent/lib/monitor.ts"), [
    "standards.owner",
    "lint.owner",
    "types.owner",
    "tests.owner",
  ]);
  const testOnly = selection("agents/ad-destination-audit/tests/coordinate.test.ts");
  assert.ok(testOnly.includes("tests.isolatedChanged"));
  assert.ok(!testOnly.includes("verify.standalone"));
});

test("focused agents retain affected integrations and mixed edits run each gate once", () => {
  const slack = "agents/linkedin-competitor-tracker/agent/tools/manage.ts";
  const audit = "agents/ad-destination-audit/agent/lib/results.ts";
  const checks = selection(slack, audit);
  assert.ok(checks.includes("eve.inspectMount"));
  assert.ok(!checks.includes("full"));
  for (const task of ["smoke.signedSlack", "verify.standalone"]) {
    assert.equal(checks.filter((t) => t === task).length, 1);
    assert.equal(selection(slack, audit, "turbo.json").filter((t) => t === task).length, 1);
  }
  assert.ok(selection("agents/brand-partner/agent/instructions.ts").includes("evals.discoverOwner"));
});

test("missing, shared, policy, permissions and unknown changes keep all CI gates", () => {
  for (const files of [
    [],
    ["apps/backend/src/config.ts"],
    ["packages/agent-contract/src/agent.ts"],
    ["packages/agent-standards/runner/index.mjs"],
    ["agents/brand-partner/agent/lib/access.ts"],
    ["unknown"],
  ]) {
    const tasks = selection(...files);
    for (const task of ["full", "scaffold.smoke", "smoke.signedSlack", "verify.standalone"])
      assert.ok(tasks.includes(task), task);
  }
});

test("documentation shortcut excludes shipped documentation and mixed edits", () => {
  assert.ok(docsOnly(["README.md", "packages/agent-runtime/README.md"]));
  for (const path of [
    "TESTING.md",
    "agents/ad-destination-audit/README.md",
    "deployment/GETTING_STARTED.md",
    "package.json",
  ])
    assert.ok(!docsOnly(["README.md", path]));
});

test("preflight and CI compare committed trees, retain both sides of renames and reject stale branches", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "checks-ci-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = () => {
    git("add", ".", ":!untracked");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-qm",
      "fixture",
    );
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ workspaces: ["agents/*"] }));
  const base = commit();
  writeFileSync(join(dir, "README.md"), "Guide");
  const docs = commit();
  assert.ok(docsOnly(comparison(base, dir).files));
  const output = join(dir, ".git/result");
  execFileSync(process.execPath, [resolve("packages/agent-standards/runner/preflight.mjs"), base], {
    cwd: dir,
    env: { ...process.env, GITHUB_OUTPUT: output },
  });
  assert.equal(readFileSync(output, "utf8"), "docs=true\nbase=" + base + "\n");
  // Even a consumer treating all Markdown as docs must validate worked cases first.
  mkdirSync(join(dir, "agents/demo/references"), { recursive: true });
  const files = roleFiles({
    name: "demo", description: "Summarize the input.", instructions: "Return one sentence summarizing the request.",
    example: "I need a ticket.", expected: "Request a ticket.", contrast: "I have one.", contrastExpected: "No new request.",
  });
  for (const [file, body] of Object.entries(files)) writeFileSync(join(dir, "agents/demo", file), body);
  writeFileSync(join(dir, "checks.config.json"), JSON.stringify({ ci: { docs: ["**/*.md"] } }));
  const valid = commit();
  writeFileSync(join(dir, "agents/demo/references/good.md"), files["references/good.md"].replace("No new request.", "TODO"));
  commit();
  assert.throws(() => execFileSync(process.execPath, [resolve("packages/agent-standards/runner/preflight.mjs"), valid], {
    cwd: dir, env: { ...process.env, GITHUB_OUTPUT: output }, stdio: "pipe",
  }), /good\.md.*Contrast \/ Expected/);
  git("checkout", "-q", "--detach", docs);
  mkdirSync(join(dir, "agents/demo/agent/lib"), { recursive: true });
  writeFileSync(join(dir, "agents/demo/package.json"), '{"name":"@melon/demo"}');
  const lib = "agents/demo/agent/lib/logic.ts";
  writeFileSync(join(dir, lib), "export const value = 1;");
  const start = commit();
  writeFileSync(join(dir, lib), "export const value = 2;");
  commit();
  writeFileSync(join(dir, "untracked"), "unrelated");
  const preview = (ref) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [resolve("packages/agent-standards/runner/index.mjs"), "--ci", "--base", ref, "--plan", "--json"],
        { cwd: dir },
      ),
    );
  assert.equal(preview(start).eligible, true);
  assert.equal(preview(docs).eligible, false);
  assert.equal(preview("missing").jobs[0].task, "full");
  renameSync(join(dir, lib), join(dir, "README.md"));
  const later = commit();
  assert.deepEqual(comparison(start, dir).files.sort(), ["README.md", lib]);
  git("checkout", "-q", "--detach", start);
  assert.throws(() => comparison(later, dir));
  writeFileSync(join(dir, "README.md"), "[broken](missing.md)");
  assert.throws(() => checkLinks(join(dir, "README.md")), /missing link/);
});
