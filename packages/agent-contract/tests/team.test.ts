import assert from "node:assert/strict";
import test from "node:test";
import { roleContext, teamContext } from "@melon/agent-contract";

const writer = { name: "Writer", description: "Writes", instructions: "Prepare drafts" };
const editor = { name: "Editor", description: "Reviews", instructions: "Check spelling" };

for (const heading of ["#", "##"]) {
  test(heading + " headings keep the mission shared, objectives lead-only and full guide on demand", () => {
    const team = {
      name: "Publishing",
      instructions: [
        "Mission\nHelp readers", "Objectives\nDaily target", "Collaboration\nUse reviewers", "References\nStyle guide",
      ].map(section => heading + " " + section).join("\n\n"),
    };
    const lead = teamContext(team, writer, { editor });
    const child = lead.specialists.editor;
    assert.match(lead.systemInstructions, /^Prepare drafts[\s\S]*Help readers[\s\S]*Daily target/);
    assert.match(child.systemInstructions, /^Check spelling[\s\S]*Help readers/);
    assert.doesNotMatch(child.systemInstructions, /Daily target|Use reviewers|Style guide|Prepare drafts/);
    assert.doesNotMatch(lead.systemInstructions, /Use reviewers|Style guide|Check spelling/);
    assert.equal(lead.catalog.teamGuides?.Publishing, team.instructions);
    assert.deepEqual(lead.catalog.groups, [team.name]);
    assert.deepEqual(lead.files, {
      "agent.md": roleContext(writer).files["agent.md"],
      "subagents/editor/agent.md": roleContext(editor).files["agent.md"],
    });
    assert.deepEqual(Object.keys(teamContext(team, writer).files), ["agent.md"]);
  });
}

test("worked cases stay on demand and resolve relative to the installed role", () => {
  const lead = { ...writer, instructions: "See [cases](references/good.md).", good: "A writing case" };
  const child = { ...editor, instructions: "Check [cases](references/good.md#contrast).", good: "An editing case" };
  const context = teamContext({ name: "Publishing", instructions: "Help writers" }, lead, { editor: child });
  assert.match(context.files["agent.md"], /\]\(good\.md\)/);
  assert.match(context.files["subagents/editor/agent.md"], /\]\(good\.md#contrast\)/);
  assert.equal(context.files["good.md"], lead.good);
  assert.equal(context.files["subagents/editor/good.md"], child.good);
  assert.ok(context.systemInstructions.includes("/workspace/Agents/Writer/good.md"));
  assert.ok(context.specialists.editor.systemInstructions.includes("/workspace/Agents/Writer/subagents/editor/good.md"));
  const updated = teamContext({ name: "Publishing", instructions: "Help writers" }, { ...lead, good: "Revised" }, { editor: child });
  assert.equal(context.systemInstructions, updated.systemInstructions);
  assert.doesNotMatch(JSON.stringify([context.catalog, context.systemInstructions, context.specialists]), /writing case|editing case/);
});

test("a standalone role keeps its own instructions first without a team or workspace", () => {
  assert.equal(roleContext(writer, undefined, { principles: "Shared" }).systemInstructions, "Prepare drafts\n\nShared");
  assert.equal(roleContext(writer).systemInstructions, writer.instructions);
  assert.deepEqual(roleContext(writer).catalog, {});
});
