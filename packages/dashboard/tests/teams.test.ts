import assert from "node:assert/strict";
import test from "node:test";
import type { Definition } from "@melon/agent-contract";
import { resolveScope, teamMarkdown } from "../lib/teams";

test("the roster follows published roles and only summarizes the selected team's authorized resources", () => {
  const desk: Definition = {
    id: "desk", name: "Help desk", description: "Handle requests", version: "1",
    inputSchema: {}, outputSchema: {}, example: null, groups: ["Support"],
    teamGuides: { Support: "Handle urgent cases first.", Finance: "PRIVATE" },
    instructions: "PRIVATE INSTRUCTIONS",
    skills: ["reply-writing"],
    capabilities: [{ name: "search", label: "Search tickets", description: "PRIVATE USAGE", schema: { internal: "PRIVATE SCHEMA" } }],
    roles: [{ id: "editor", kind: "delegate", name: "Editor", activation: "As needed", description: "Revise replies." }],
    resources: [{ id: "tickets", name: "Tickets", audience: "Desk only", actions: "Read", storage: "Team SQLite" }],
  };
  const hidden = { ...desk, id: "other", name: "Outside agent", groups: ["Finance"] };
  const roster = teamMarkdown("Support", [desk, hidden]);
  assert.match(roster, /Handle urgent cases first/);
  assert.match(roster, /Editor via Help desk — Revise replies/);
  assert.match(roster, /Search tickets/);
  assert.match(roster, /reply-writing/);
  assert.match(roster, /Tickets — Desk only · Read · Team SQLite/);
  assert.doesNotMatch(roster, /PRIVATE|Outside agent/);
  desk.roles![0].description = "Translate replies.";
  assert.match(teamMarkdown("Support", [desk]), /Translate replies/);
  assert.doesNotMatch(teamMarkdown("Support", [{ ...desk, roles: [], resources: [] }]), /Editor|Team SQLite/);
});

test("team, standalone and global scopes stay distinct even for deep links", () => {
  const a = {id:"a", groups:["East","West"]} as Definition;
  const b = {id:"b", groups:["East"]} as Definition;
  const c = {id:"c"} as Definition;
  const agents = [a,b,c];
  assert.deepEqual(resolveScope(agents,"").members, agents);
  assert.deepEqual(resolveScope(agents,"","a").members, [a,b]);
  assert.deepEqual(resolveScope(agents,"West","a").members, [a]);
  assert.deepEqual(resolveScope(agents,"","c").members, [c]);
  assert.equal(resolveScope(agents,"West","b").valid,false);
  assert.equal(resolveScope(agents,"East","c").valid,false);
  assert.equal(resolveScope(agents,"Unknown").valid,false);
  assert.equal(resolveScope(agents,"","missing").valid,false);
});
