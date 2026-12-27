import assert from "node:assert/strict";
import test from "node:test";
import type { Definition } from "@melon/agent-contract";
import { agentLabels, canChat, chatDraft, chatHref, conversationChoices, directory, matchDestination, shortcuts } from "../lib/directory";

function definition(id: string): Definition {
  return { id, name: "Analyst", version: "1", description: "Service desk",
    inputSchema: {}, outputSchema: {}, example: null, groups: ["North", "Policy"],
    examples: ["Draft replies to support tickets"], skills: ["escalation"],
    resources: [{ id: "cases", name: "Case files", storage: "Local", audience: "Desk", actions: "Read" }] };
}

test("external transcripts can open without offering a new dashboard chat", () => {
  const external = definition("external");
  const channel = { ...definition("channel"), channelOnly: { channel: "Slack", examples: [] } };
  const chat = { ...definition("chat"), dashboardChat: true };
  const agents = [external, channel, chat];
  assert.deepEqual(conversationChoices(agents, "s"), agents);
  assert.deepEqual(conversationChoices(agents, "chat"), [channel, chat]);
  assert.deepEqual(agents.filter(canChat), [chat]);
});

test("search matches published tasks and groups while retaining separate IDs and private collections", () => {
  const items = directory([definition("east"), definition("west")]);
  assert.equal(items.length, 6);
  const hits = items.flatMap(item => matchDestination(item, "policy reply"));
  assert.equal(hits[0].hint?.text, "Draft replies to support tickets");
  assert.deepEqual(hits.map(h => h.item.href), ["/agents/east", "/agents/west"]);
  assert.ok(items.some(item => matchDestination(item, "escalation").length));
  assert.ok(items.every(item => !matchDestination(item, "unpublished").length));
  assert.deepEqual(items.filter(i => i.kind === "team").map(i => i.href), ["/teams/North", "/teams/Policy"]);
});

test("Finder opens the exact skill on its published owners, even with repeated or encoded names", () => {
  const agent: Definition = {
    ...definition("east"),
    roles: ["ed/de", "ed&en"].map(id => ({
      id, kind: "delegate", name: id.endsWith("de") ? "German editor" : "English editor",
      description: "Localizes copy", activation: "As needed", skills: ["reply_style#1"],
    })),
    skills: ["reply_style#1", "escalation"],
  };
  const items = directory([agent, { ...agent, id: "west", groups: ["South"] }]);
  const search = (query: string) => items.flatMap(i => matchDestination(i, query)).map(m => m.href);
  assert.deepEqual(search("north german reply style"), ["/agents/east#role/ed%2Fde/skills/reply_style%231"]);
  assert.deepEqual(search("south reply-style"), [
    "/agents/west#role/ed%2Fde/skills/reply_style%231", "/agents/west#role/ed%26en/skills/reply_style%231",
  ]);
  assert.deepEqual(search("south german editor"), ["/agents/west#role/ed%2Fde"]);
  assert.deepEqual(search("south escalation"), ["/agents/west#skills"]);
  assert.deepEqual(search("north south"), []);
});

test("New chat retains the published skill and specialist through either kind of parent chat", () => {
  const agent: Definition = {
    ...definition("east"),
    dashboardChat: true,
    description: "Draft replies",
    examples: ["Write German replies"],
    roles: [{ id: "ed/de", kind: "delegate", name: "Editor", activation: "As needed",
      description: "Localizes copy", skills: ["german-writing#1"] }],
  };
  const [item] = directory([agent]);
  const matches = matchDestination(item, "German replies", "chat");
  assert.equal(matches.length, 1);
  const href = chatHref(agent, matches[0].hint);
  assert.equal(href, "/chat/east?role=ed%2Fde&skill=german-writing%231");
  const params = new URL(href + "&message=send&text=send", "https://local.invalid").searchParams;
  const draft = chatDraft(agent, params);
  assert.equal(draft?.href, href);
  assert.match(draft!.text, /Editor.*german writing#1/);
  assert.doesNotMatch(draft!.text, /send/);
  assert.deepEqual(chatDraft({ ...agent, dashboardChat: false, conversation: { field: "input", placeholder: "" },
    roles: agent.roles?.map(r => ({ ...r, skills: undefined })),
    skillBundles: [{ name: "german-writing#1", description: "", guides: { "ed/de": "" }, files: {} }],
  }, params), draft);
  const specialist = chatDraft(agent, new URLSearchParams("role=ed%2Fde"));
  assert.match(specialist!.text, /Editor/);
  assert.notEqual(specialist?.href, draft?.href);
  assert.notEqual(specialist?.href, chatHref(agent));
  for (const invalid of ["message=send", "role=fake", "role=ed/de&skill=escalation",
    "role=ed/de&role=fake", "role=ed/de&skill=fake", "skill=german-writing%231"])
    assert.equal(chatDraft(agent, new URLSearchParams(invalid)), undefined);
});

test("large installations keep both types discoverable and filter missing shortcuts before counting", () => {
  const items = directory(Array.from({ length: 25 }, (_, i) => definition(String(i))));
  const initial = shortcuts(items, [], [], 9);
  assert.equal(initial.filter(d => d.agent).length, 5);
  const pins = ["agent/removed", ...items.slice(20,35).map(d => d.key)];
  assert.deepEqual(shortcuts(items, pins, ["collection/removed"], 9), items.slice(20,29));
  assert.deepEqual(shortcuts(items.slice(21), pins, [], 3), items.slice(21,24));
});

test("activity and schedule filters disambiguate repeated names across and within teams", () => {
  const agents = [definition("east"), definition("west"), { ...definition("south"), groups: ["South"] }];
  const labels = agentLabels(agents);
  assert.equal(labels.get("south"), "Analyst · South");
  assert.equal(labels.get("east"), "Analyst · North, Policy · east");
  assert.equal(agentLabels(agents.slice(0, 1)).get("east"), "Analyst");
});
