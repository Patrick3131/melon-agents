import { execFileSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDefinitions, parseDefinition } from "../definitions.mjs";
import { roleFiles, scaffold, teamFile } from "../../agent-scaffold/index.ts";

const spec = {
  name: "triage", description: "Summarize the problem.",
  instructions: "Return the reported problem in one line, or say it is unknown.",
  example: "My screen froze.", expected: "Frozen screen",
  contrast: "Everything works.", contrastExpected: "No problem reported",
};
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "roles-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const dir = id => mkdirSync(join(root, id), { recursive: true });
  const put = (id, value) => writeFileSync(join(root, id), value);
  const role = (id = "agents/triage", input = spec) => {
    dir(id + "/references");
    const files = roleFiles(input);
    for (const [file, body] of Object.entries(files)) put(id + "/" + file, body);
    return files;
  };
  const warnings = [];
  const check = (write = false) => checkDefinitions(root, { write, warn: msg => warnings.push(msg) });
  dir("agents/triage");
  return { root, dir, put, role, check, warnings };
}

test("legacy exemptions are exact and must retire with migration or deletion", t => {
  const { dir, put, check, warnings } = fixture(t);
  assert.throws(() => check(), /triage\/agent.md/);
  put("legacy-agents.json", '["agents/triage"]');
  check();
  assert.equal(warnings.length, 1);
  dir("agents/triage/agent/subagents/new");
  assert.throws(() => check(), /new\/agent.md/);
  put("agents/triage/agent.md", scaffold(spec)["agent.md"]);
  assert.throws(() => check(), /Remove migrated/);
  put("legacy-agents.json", '["agents/deleted"]');
  assert.throws(() => check(), /stale exception/);
});

test("scaffold matches generated input, rejects malformed roles and stale outputs", t => {
  const { put, role, check } = fixture(t);
  const files = role();
  check();
  const md = files["agent.md"];
  assert.ok(!md.includes(spec.contrastExpected));
  assert.throws(() => parseDefinition(md.replace("## Mission", "## Other"), "agent"), /Mission/);
  assert.throws(() => parseDefinition(md.replace(spec.instructions, "TODO"), "agent"), /Responsibilities/);
  put("agents/triage/agent.md", md + "See [missing](references/example.md).");
  assert.throws(() => check(true), /invalid reference/);
  put("agents/triage/agent.md", md + "Use plain language.");
  assert.throws(() => check(), /--write/);
  check(true);
  check();
});

test("the checked cases drive the generated role and allow the same decision for distinct inputs", t => {
  const { put, role, check } = fixture(t);
  const input = { ...spec, contrast: "My screen froze again.", contrastExpected: spec.expected };
  const files = role("agents/triage", input);
  const good = files["references/good.md"];
  const lead = scaffold(input);
  assert.equal(lead["references/good.md"], good);
  assert.deepEqual(scaffold(input), lead);
  const assets = JSON.parse(lead["package.json"]).agentAssets;
  for (const path of ["references/good.md", "agent.generated.json"]) assert.ok(assets.includes(path));
  assert.ok(!lead["evals/example.eval.ts"].includes(input.expected));
  const original = check().get("agents/triage");
  assert.equal(original.cases[0].expected, original.cases[1].expected);
  const path = "agents/triage/references/good.md";
  for (const value of ["", "TBD", "..."]) {
    put(path, good.replace(spec.expected, value));
    assert.throws(() => check(true), /triage.*references\/good.md.*Example \/ Expected/);
  }
  put(path, good.replace(input.contrast, input.example));
  assert.throws(() => check(true), /Contrast \/ Input/);
  put(path, good.replace(spec.expected, "Ask about the device.") + "\n## Notes\nOptional context\n");
  assert.throws(() => check(), /triage\/agent.generated.json/);
  const revised = check(true).get("agents/triage");
  assert.equal(revised.instructions, original.instructions);
  assert.equal(revised.cases[0].expected, "Ask about the device.");
  assert.ok(revised.good.includes("Optional context"));
  check();
});

test("worked cases require a References link and cannot escape through a linked folder", t => {
  const { root, put, role, check } = fixture(t);
  const md = role()["agent.md"];
  put("agents/triage/agent.md", md.replace("references/good.md", "../good.md"));
  assert.throws(() => check(true), /link references\/good.md/);
  put("agents/triage/agent.md", md);
  role("agents/another");
  const path = join(root, "agents/triage/references");
  rmSync(path, { recursive: true });
  symlinkSync(join(root, "agents/another/references"), path, "dir");
  assert.throws(() => check(true), /invalid reference references\/good.md/);
});

test("team directory is stable, contains only summaries and rejects unknown roles", t => {
  const { dir, put, role, check, root } = fixture(t);
  const team = members => teamFile({
    name: "Support", members, mission: "Help users", objectives: "Resolve tickets",
    collaboration: "Share evidence", references: "Use supplied tickets",
  });
  const path = "teams/support/team.md";
  dir("teams/support");
  const sub = "agents/triage/agent/subagents/reviewer";
  role();
  role(sub, { ...spec, name: "reviewer" });
  put(path, team([sub, "agents/triage"]));
  check(true);
  check();
  const roster = JSON.parse(readFileSync(join(root, "teams/support/team.generated.json"), "utf8"));
  assert.deepEqual(roster.members.map(m => m.id), ["agents/triage", sub]);
  assert.ok(!JSON.stringify(roster).includes(spec.instructions));
  put(path, team(["agents/unknown"]));
  assert.throws(() => check(true), /unknown or unmigrated/);
});

test("generator creates a specialist and validates membership before creating a team", t => {
  const { root, put, role, check } = fixture(t);
  const create = (kind, input, ...args) => {
    put("input.json", JSON.stringify(input));
    return execFileSync(process.execPath, [join(import.meta.dirname, "../../../scripts/agents/create.mjs"),
      kind, "input.json", ...args], { cwd: root, stdio: "pipe" });
  };
  create("agent", { ...spec, name: "support" });
  create("agent", { ...spec, name: "draft-review" }, "support");
  const team = { id: "help", name: "Help", mission: "Help", objectives: "Answer user questions",
    collaboration: "Share drafts", references: "Supplied messages" };
  role();
  assert.throws(() => create("team", { ...team, members: ["agents/unknown"] }), /unknown or unmigrated/);
  create("team", { ...team, members: ["agents/support", "agents/support/agent/subagents/draft_review"] });
  check();
  assert.throws(() => create("agent", { ...spec, name: "support" }), /EEXIST/);
  const cases = "agents/support/references/good.md";
  const sample = "agents/support/examples/input.json";
  put(cases, readFileSync(join(root, cases), "utf8").replace(spec.example, "An updated request"));
  assert.throws(check, /generated.json/);
  check(true);
  assert.deepEqual(JSON.parse(readFileSync(join(root, sample), "utf8")), { message: "An updated request" });
  put(sample, "{}");
  assert.throws(check, /examples\/input.json/);
  check(true);
  check();
  put("agents/support/package.json", "{}");
  put(sample, '{"custom":true}');
  check(true);
  assert.equal(readFileSync(join(root, sample), "utf8"), '{"custom":true}');
});

test("a specialist reuses an existing definition and detects drift and duplicate owners", t => {
  const { dir, put, role, check } = fixture(t);
  const child = "agents/triage/agent/subagents/helper";
  dir(child);
  const original = role()["agent.md"];
  put(child + "/agent.source.json", JSON.stringify({source:"agents/triage", name:"Helper"}));
  assert.equal(check(true).get(child).name, "Helper");
  put("agents/triage/agent.md", original + "\nAdditional guidance.\n");
  assert.throws(() => check(), /helper\/agent.generated.json/);
  const roles = check(true);
  assert.equal(roles.get(child).instructions, roles.get("agents/triage").instructions);
  assert.equal(roles.get(child).good, roles.get("agents/triage").good);
  put(child + "/agent.md", original);
  assert.throws(() => check(), /only a specialist/);
});

test("a pinned role resolves worked cases from its archive before installation", t => {
  const { dir, put, role, check, root } = fixture(t);
  role();
  const child = "agents/triage/agent/subagents/helper";
  dir(child);
  dir("vendor");
  put("package.json", JSON.stringify({ dependencies: { "@demo/helper": "file:vendor/helper.tgz" } }));
  put(child + "/agent.source.json", JSON.stringify({ source: "@demo/helper" }));
  const source = role("package", { ...spec, name: "helper" });
  const pack = (...paths) => execFileSync("tar", ["-czf", "vendor/helper.tgz", ...paths], { cwd: root });
  pack("package/agent.md");
  assert.throws(() => check(true), /package\/references\/good.md/);
  pack("package");
  assert.equal(check(true).get(child).good, source["references/good.md"]);
  put("package/references/good.md", source["references/good.md"] + "\n## Note\nUpdated\n");
  pack("package");
  assert.throws(() => check(), /helper\/agent.generated.json/);
  check(true);
  dir(child + "/references");
  put(child + "/references/good.md", source["references/good.md"]);
  assert.throws(() => check(true), /only a specialist/);
});
