import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { additiveRegistry, eligible, onlyWorkspaceLinks, options, plan, policy, validate } from "../../runner/plan.mjs";
import { isolate, runCases } from "../../runner/case.mjs";
import scenarios from "./scenarios.json" with { type: "json" };
import turbo from "../../../../turbo.json" with { type: "json" };

const work = ["agents/example", "agents/new-agent", "agents/broken", "packages/base", "packages/lib"].map(
  (dir) => ({
    dir,
    name: dir,
    deps: dir === "agents/example" ? ["packages/lib"] : dir === "packages/lib" ? ["packages/base"] : [],
  }),
);
for (const row of scenarios)
  test(row.case, () => {
    const facts = new Map(row.changed.map((path) => [path, row.facts ?? []]));
    const jobs = plan({ work, files: row.changed, facts });
    const tasks = jobs.map((j) => j.task);
    if (row.expectedTasks) assert.deepEqual(tasks, row.expectedTasks);
    if (row.expectedOwners) assert.deepEqual([...new Set(jobs.map((j) => j.target))], row.expectedOwners);
    for (const task of row.mustInclude ?? []) assert.ok(tasks.includes(task), task);
    for (const task of row.forbid) assert.ok(!tasks.includes(task), task);
    assert.ok(!jobs.some((j) => j.target === "agents/broken"));
    assert.equal(new Set(jobs.map((j) => j.task + ":" + j.target)).size, jobs.length);
  });
test("shared changes reach transitive consumers once", () => {
  const jobs = plan({ work, owner: "packages/base" });
  assert.deepEqual(
    jobs.filter((j) => j.task === "tests.owner").map((j) => j.target),
    ["packages/base", "packages/lib", "agents/example"],
  );
});
test("deployment tests cannot reuse stale backend results", () => {
  assert.equal(turbo.tasks["@melon/installation#test"].cache, false);
});
test("only exact additive workspace links avoid a broad check", () => {
  const before = { packages: { shared: { version: "1" } } };
  const after = {
    packages: {
      ...before.packages,
      "agents/a": { name: "a" },
      "node_modules/a": { resolved: "agents/a", link: true },
    },
  };
  assert.ok(onlyWorkspaceLinks(before, after, ["agents/a"]));
  assert.ok(!onlyWorkspaceLinks(before, after, ["agents/missing"]));
  after.packages.shared = { version: "2" };
  assert.ok(!onlyWorkspaceLinks(before, after, ["agents/a"]));
});
test("invalid routes and ambiguous flags fail", () => {
  assert.throws(() => validate({ ...policy, routes: [...policy.routes, policy.routes[0]] }));
  assert.throws(() => validate({ ...policy, routes: [{ id: "bad", paths: ["**"], add: ["typo"] }] }));
  assert.throws(() => options(["--changed", "--agent", "example"]));
});
test("a typo cannot turn an empty selection green", () => {
  assert.throws(
    () => runCases(["packages/agent-standards/tests/checks.test.mjs"], "^no such test$"),
    /NO_MATCHING_CASE/,
  );
});
test("an additive registry change cannot conceal a removed or reordered installation", () => {
  const before = "return [a, b];";
  const after = 'import { installation as example } from "../agents/example/host";\nreturn [a, example, b];';
  assert.ok(additiveRegistry(before, after, ["agents/example"]));
  assert.ok(!additiveRegistry(before, after.replace("a, ", ""), ["agents/example"]));
  assert.ok(!additiveRegistry(before, after.replace("a, example, b", "b, a, example"), ["agents/example"]));
});

test("real Git changes keep both rename paths and detect removed workflow directives", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "plan-diff-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir });
  git("init", "-q");
  const file = "agents/example/agent/tools/delegate.ts";
  const moved = "agents/example/agent/tools/renamed.ts";
  mkdirSync(join(dir, "agents/example/agent/tools"), { recursive: true });
  writeFileSync(join(dir, file), 'export function run() { "use workflow"; }');
  git("add", file);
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
  renameSync(join(dir, file), join(dir, moved));
  writeFileSync(join(dir, moved), "export function run() {}");
  const moduleUrl = new URL("../../runner/plan.mjs", import.meta.url).href;
  const source =
    "import { changes } from " +
    JSON.stringify(moduleUrl) +
    "; const { files, facts }=changes(); console.log(JSON.stringify({ files, facts:[...facts] }));";
  const diff = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", source], { cwd: dir }),
  );
  assert.deepEqual(diff.files.sort(), [file, moved].sort());
  assert.deepEqual(new Map(diff.facts).get(file), ["workflowEntryChanged"]);
});

test("selection distinguishes skipped cases, duplicate titles, suites and dynamic children", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "case-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "cases.mjs");
  const setup = 'import { test, describe } from "node:test";\n';
  writeFileSync(
    file,
    setup +
      `
    test.skip("later",()=>{});
    describe("suite",()=>{ for(const id of [1,2]) test("row "+id,()=>{}); });
    test("parent",async t=>{await t.test("child",()=>{});});
  `,
  );
  assert.throws(() => runCases([file], "^later$"), /NO_MATCHING_CASE/);
  assert.equal(isolate(file), 3);
  writeFileSync(file, setup + 'test("duplicate",()=>{}); test("duplicate",()=>{});');
  assert.throws(() => isolate(file), /Ambiguous/);
});

test("owner logic, prompts and tests use focused CI by default", () => {
  const logic = "agents/example/agent/lib/ranking.ts";
  const allowed = (files) => eligible(files, plan({ files, work }));
  assert.ok(allowed(["agents/example/agent/lib/prompt.ts"]));
  assert.ok(allowed([logic, "agents/example/tests/ranking.test.ts"]));
  assert.ok(!allowed([]));
  for (const extra of [
    "agents/example/agent/lib/access.ts",

    "agents/example/definition.ts",
    "checks.config.json",
    "packages/base/index.ts",
    "mystery",
  ])
    assert.ok(!allowed([logic, extra]), extra);
});
