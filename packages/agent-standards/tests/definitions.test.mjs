import { execFileSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDefinitions, parseDefinition } from "../definitions.mjs";
import { scaffold, teamFile } from "../../agent-scaffold/index.ts";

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
  const warnings = [];
  const check = (write = false) => checkDefinitions(root, { write, warn: msg => warnings.push(msg) });
  dir("agents/triage");
  return { root, dir, put, check, warnings };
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
  const { put, check } = fixture(t);
  const files = scaffold(spec);
  for (const file of ["agent.md", "agent.generated.json"]) put("agents/triage/" + file, files[file]);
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

test("team directory is stable, contains only summaries and rejects unknown roles", t => {
  const { dir, put, check, root } = fixture(t);
  const team = members => teamFile({
    name: "Support", members, mission: "Help users", objectives: "Resolve tickets",
    collaboration: "Share evidence", references: "Use supplied tickets",
  });
  const path = "teams/support/team.md";
  dir("teams/support");
  dir("agents/triage/agent/subagents/reviewer");
  const sub = "agents/triage/agent/subagents/reviewer";
  put("agents/triage/agent.md", scaffold(spec)["agent.md"]);
  put(sub + "/agent.md", scaffold({ ...spec, name: "reviewer" })["agent.md"]);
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
  const { root, put, check } = fixture(t);
  const create = (kind, input, ...args) => {
    put("input.json", JSON.stringify(input));
    return execFileSync(process.execPath, [join(import.meta.dirname, "../../../scripts/agents/create.mjs"),
      kind, "input.json", ...args], { cwd: root, stdio: "pipe" });
  };
  create("agent", { ...spec, name: "support" });
  create("agent", { ...spec, name: "draft-review" }, "support");
  const team = { id: "help", name: "Help", mission: "Help", objectives: "Answer user questions",
    collaboration: "Share drafts", references: "Supplied messages" };
  const roles = scaffold(spec);
  for (const file of ["agent.md", "agent.generated.json"]) put("agents/triage/" + file, roles[file]);
  assert.throws(() => create("team", { ...team, members: ["agents/unknown"] }), /unknown or unmigrated/);
  create("team", { ...team, members: ["agents/support", "agents/support/agent/subagents/draft_review"] });
  check();
  assert.throws(() => create("agent", { ...spec, name: "support" }), /EEXIST/);
});
