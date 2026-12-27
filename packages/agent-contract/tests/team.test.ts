import assert from "node:assert/strict";
import test from "node:test";
import { teamContext } from "@melon/agent-contract";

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
