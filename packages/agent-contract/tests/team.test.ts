import assert from "node:assert/strict";
import test from "node:test";
import { roleContext, teamContext } from "@melon/agent-contract";

test("the public team brief shares role descriptions without leaking private instructions or modifying an installed role", () => {
  const members = [
    { name: "Reader", description: "Reads documents." },
    { name: "Writer", description: "Prepares drafts." },
    { name: "Reviewer", description: "Checks public reports." },
  ];
  const context = { name: "Publishing", members, lead: "Writer" };
  const editor = { name: "Editor", description: "Edits drafts.", systemInstructions: "Private to Editor" };
  const translator = { name: "Translator", description: "Translates copy. Longer detail.", systemInstructions: "Private to Translator" };
  const shared = teamContext({ ...context, roles: { editor, translator } });
  for (const member of members) assert.ok(shared.brief.includes(member.description));
  assert.ok(shared.specialists.editor.systemInstructions.includes("Translates copy."));
  assert.ok(!shared.specialists.editor.systemInstructions.includes(translator.systemInstructions));
  assert.ok(!shared.specialists.translator.systemInstructions.includes(editor.systemInstructions));
  assert.ok(!shared.brief.includes("Longer detail."));
  assert.equal(editor.systemInstructions, "Private to Editor");
  const solo = teamContext({ ...context, roles: {} });
  assert.doesNotMatch(solo.brief, /Specialists|Translator/);
});

test("role context keeps the shared prefix stable and exposes only the assigned instructions", () => {
  const role = { name: "Writer", description: "Writes", instructions: "Prepare drafts" };
  const editor = { id: "editor", name: "Editor", description: "Reviews", instructions: "Private review notes" };
  const team = { name: "Publishing", instructions: "Work together", members: [{ id: "writer", ...role }, editor] };
  const context = roleContext(role, team, "Shared");
  assert.deepEqual(roleContext(role, { ...team, members: [...team.members].reverse() }, "Shared"), context);
  assert.ok(context.systemInstructions.startsWith("Shared\n\n# Publishing"));
  assert.ok(context.systemInstructions.endsWith(role.instructions));
  assert.ok(context.files["directory.md"].includes("Editor"));
  assert.ok(!JSON.stringify(context).includes(editor.instructions));
  assert.equal(roleContext(role).systemInstructions, role.instructions);
});
