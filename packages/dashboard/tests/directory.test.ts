import assert from "node:assert/strict";
import test from "node:test";
import type { Definition } from "@melon/agent-contract";
import { agentLabels, canChat, fileRecipients, fileQuestion, chatDraft, chatHref, conversationChoices, directory, directoryMembers, findDestinations, matchDestination, destinationLink, pinnedDestination } from "../lib/directory";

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
  assert.deepEqual(items.filter(i => i.kind === "team").map(i => i.href), ["/activity?team=North", "/activity?team=Policy"]);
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

test("team destinations are unambiguous and stored pins are resolved against current access", () => {
  const members = Array.from({length: 25}, (_,i) => definition("member-" + i));
  const items = directory(members);
  const target = matchDestination(items[22], "Analyst")[0];
  assert.equal(destinationLink(target), "/agents/member-22?team=North");
  const link = destinationLink(target,"North");
  assert.equal(link, "/agents/member-22?team=North");
  assert.equal(pinnedDestination(link, members, items)?.name, "Analyst");
  assert.equal(pinnedDestination(link, members.slice(0,20), items), undefined);
  const sheet = "/workspace?team=North&tab=tables&agent=member-22&view=cases";
  assert.equal(pinnedDestination(sheet,members,items)?.kind,"table");
  for (const bad of [sheet.replace("cases","other"), sheet.replace("tables","files"),
    link + "&role=missing", link + "&agent=another", "//other.invalid", "/agents/member-22?team=Other"])
    assert.equal(pinnedDestination(bad,members,items), undefined);
});

test("activity and schedule filters disambiguate repeated names across and within teams", () => {
  const agents = [definition("east"), definition("west"), { ...definition("south"), groups: ["South"] }];
  const labels = agentLabels(agents);
  assert.equal(labels.get("south"), "Analyst · South");
  assert.equal(labels.get("east"), "Analyst · North, Policy · east");
  assert.equal(agentLabels(agents.slice(0, 1)).get("east"), "Analyst");
});

test("a named specialist ranks above folders and broad skill matches collapse by owner", () => {
  const agent: Definition = { ...definition("east"), resources: [{ ...definition("east").resources![0], name: "Sales and outreach" }],
    roles: [{ id: "writer", kind: "delegate", name: "Outreach Specialist", description: "Draft replies",
      activation: "As needed", skills: ["outreach-writing", "proposal-writing", "outreach-analysis"] }] };
  const find = (q: string) => directory([agent]).flatMap(d => matchDestination(d,q)).sort((a,b) => b.score - a.score);
  assert.equal(find("outreach")[0].href, "/agents/east#role/writer");
  assert.equal(find("outreach").filter(row => row.hint?.skill).length, 0);
  assert.equal(find("outreach specialist")[0].href, "/agents/east#role/writer");
  assert.deepEqual(find("writing specialist").map(r => r.href), ["/agents/east#role/writer"]);
  assert.equal(find("outreach writing")[0].hint?.skill, "outreach-writing");
});

test("a task matching the agent description stays with the agent unless a specialist is named", () => {
  const agent: Definition = {
    ...definition("desk"), dashboardChat:true, description:"Find freelance projects and assess requirements.",
    examples:["Find projects in Europe"],
    roles:[{id:"research", name:"Research strategist", kind:"delegate", activation:"As needed",
      description:"Find new projects and plan research."}],
  };
  const [item] = directory([agent]);
  const match = (text: string) => matchDestination(item, text, "chat")[0];
  assert.equal(destinationLink(match("find freelance projects"),"North",true), "/chat/desk?team=North");
  assert.equal(destinationLink(match("Research strategist"),"North",true), "/chat/desk?team=North&role=research");
});

test("task suggestions retain team scope and never preselect a role or skill", () => {
  const agent: Definition = {
    ...definition("east"), dashboardChat: true, description: "Draft proposals for companies",
    roles: [{ id: "ed", name: "Editor", kind: "delegate", activation: "As needed",
      description: "Prepare estimates", skills: ["budget-review"] }],
  };
  const members = directoryMembers([agent, { ...agent, id: "west", groups: ["Policy"] }], "North");
  const items = directory(members);
  assert.deepEqual(findDestinations(items, "Policy", "browse"), []);
  assert.deepEqual(findDestinations(items, "North", "browse").filter(m => m.item.kind === "team")
    .map(m => m.item.href), ["/activity?team=North"]);
  for (const [query, word] of [["Can you write a proposal?", "proposal"], ["I need a company profile", "company"],
    ["Please check my budget", "budget"], ["Can someone send estimates?", "estimates"]]) {
    const matches = findDestinations(items, query, "chat");
    assert.deepEqual(matches.map(m => m.related), [[word]]);
    assert.equal(destinationLink(matches[0], "North", true), "/chat/east?team=North");
  }
  assert.equal(findDestinations(items, "budget review", "chat")[0].hint?.skill, "budget-review");
});

test("chat suggestions use eligible recipients, defer to direct matches, and ignore incidental substrings", () => {
  const agent = { ...definition("desk"), dashboardChat: true, description: "Read reports" };
  const other = { ...agent, id: "writer", description: "Write reports" };
  const external = { ...agent, id: "external", description: "Reconcile reports" , dashboardChat: false };
  const items = directory([agent, other, external]);
  const find = (input: string) => findDestinations(items, input, "chat").map(m => m.item.agent?.id);
  assert.deepEqual(find("write reports"), ["writer"]);
  assert.deepEqual(find("reconcile my reports"), ["desk", "writer"]);
  assert.deepEqual(find("please help me with this"), []);
  assert.deepEqual(find("ad"), []);
  assert.deepEqual(find("unpublished"), []);
});

test("a named team on a global match opens the shared agent there, with an explicit scope taking priority", () => {
  const items = directory([{ ...definition("east"), dashboardChat: true }]);
  const [match] = findDestinations(items, "Policy analyst", "chat");
  assert.equal(destinationLink(match, "", true), "/chat/east?team=Policy");
  assert.equal(destinationLink(match, "North", true), "/chat/east?team=North");
  assert.equal(destinationLink(findDestinations(items, "Analyst", "agents")[0]), "/agents/east?team=North");
});

test("an exact name keeps its team choices and drops incidental matches from IDs and other team names", () => {
  const members = Array.from({ length: 24 }, (_, i) => ({
    ...definition("agent-" + i), name: "Analyst " + (i % 4 + 1), dashboardChat: true,
    groups: ["Team " + (Math.floor(i / 4) + 1)],
  }));
  for (const mode of ["agents", "chat"] as const) {
    const find = (team: string) => findDestinations(directory(directoryMembers(members, team)), "Analyst 2", mode)
      .map(match => match.item.agent?.id);
    assert.deepEqual(find(""), ["agent-1", "agent-5", "agent-9", "agent-13", "agent-17", "agent-21"]);
    assert.deepEqual(find("Team 2"), ["agent-5"]);
  }
});

test("document pins preserve a scoped file ID and reject malformed IDs",()=>{
  const member=definition("editor");
  member.resources![0]!.folder="cases";
  const items=directory([member]);
  const path="/workspace?team=North&tab=files&agent=editor&view=cases&file=plan.md";
  const href=path+"&asset=9128403f-4f4f-4ba0-9c2c-d351d46daf35";
  assert.equal(pinnedDestination(href,[member],items)?.href,href);
  assert.equal(pinnedDestination(href,[],items),undefined);
  assert.equal(pinnedDestination(path+"&asset=malformed",[member],items),undefined);
  assert.equal(pinnedDestination(href+"&asset=extra",[member],items),undefined);
});

test("file questions keep paths out of links and drafts separate from regular chats", () => {
  const agent = { ...definition("writer"), dashboardChat: true };
  const saved = new Map<string,string>();
  const storage = { setItem: (key:string,value:string) => saved.set(key,value) };
  for (const [folder, file, expected] of [
    ["team", "plan.md", "/workspace/plan.md"],
    ["working_documents", "plan.md", "/workspace/documents/plan.md"],
    ["research", "Scripts/score.py", "/workspace/knowledge/research/Scripts/score.py"],
  ]) {
    const url = new URL(fileQuestion(agent.id,"North",folder,file,storage), "https://example.test");
    assert.equal(url.pathname, "/chat/writer");
    assert.equal(url.searchParams.get("team"), "North");
    assert.ok(!url.href.includes(file));
    const draft = chatDraft(agent, url.searchParams)!;
    const message = saved.get("melon:draft:writer:new:" + draft.href)!;
    assert.ok(message.includes(expected));
    if (file.endsWith(".py")) assert.match(message, /Ask before running/);
    assert.equal(chatDraft(definition("external"), url.searchParams), undefined);
    url.searchParams.append("reference","extra");
    assert.equal(chatDraft(agent,url.searchParams), undefined);
  }
  assert.equal(saved.size, 3);
  assert.equal(chatDraft(agent,new URLSearchParams("reference=run")), undefined);
});

test("shared file questions only offer chat agents with the same folder registration", () => {
  const folder = { ...definition("a").resources![0], folder:"scripts",
    collection:{id:"shared", name:"Team", shared:true} };
  const writer = { ...definition("writer"), dashboardChat:true, resources:[folder] };
  const members = [writer, {...writer,id:"research"}, {...writer,id:"offline",dashboardChat:false},
    {...writer,id:"other",resources:[{...folder,folder:"other"}]},
    {...writer,id:"local",resources:[{...folder,collection:undefined}]}];
  assert.deepEqual(fileRecipients(members,"writer",folder).map(m=>m.id), ["writer","research"]);
  assert.deepEqual(fileRecipients(members,"local",{...folder, collection:undefined}).map(m=>m.id), ["local"]);
});
