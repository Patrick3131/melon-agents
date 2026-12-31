import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inspect, roleSettings, usesDashboardActions, integrationsForRole } from "../lib/inspector";
import type { Definition } from "@melon/agent-contract";
import { accessForRole, lessonForRole, profileCounts, behaviorsForRole, behaviorsForTool, registeredCounts, toolKey, ToolInputs, RoleInstructions, connectedActions, selectedRole, tabHash, actionLabels, toolsForRole } from "../components/agents/agent-roles";
import { workspaceSelection } from "../components/workspace/workspace-selection";

const globals = globalThis as typeof globalThis & { React?: typeof React };
const previous = globals.React;
test.before(() => { globals.React = React; });
test.after(() => { globals.React = previous; });

const def: Definition = {
  id: "minutes",
  name: "Meeting notes",
  description: "",
  version: "1",
  inputSchema: {},
  outputSchema: {},
  example: {},
  roles: [
    { id: "editor", name: "Editor", activation: "Always", description: "Writes minutes" },
    {
      id: "translator",
      kind: "delegate",
      name: "Translator",
      activation: "On request",
      description: "Localizes notes",
      scope: "Selected paragraphs",
      publicInstructions: "Retain dates.",
    },
  ],
  capabilities: [
    { name: "publish", description: "", roleIds: ["editor"] },
    { name: "read", description: "", roleIds: ["translator", "editor"] },
    { name: "legacy", description: "" },
  ],
};
test("tool filters only attribute explicitly published roles", () => {
  const tools = def.capabilities!;
  assert.deepEqual(
    toolsForRole(tools, "translator").map((t) => t.name),
    ["read"],
  );
  assert.deepEqual(
    toolsForRole(tools, "editor").map((t) => t.name),
    ["publish", "read"],
  );
  assert.deepEqual(toolsForRole(tools, "other"), []);
  assert.equal(toolsForRole(tools), tools);
});
test("role links address a single definition and tab even with special characters", () => {
  const role = { ...def.roles![1], id: "translator / EN#DE" };
  const definition = { ...def, roles: [role] };
  const hash = tabHash("Tools", role);
  assert.equal(hash, "#role/translator%20%2F%20EN%23DE/tools");
  assert.equal(selectedRole(definition, hash), role);
  assert.equal(selectedRole(definition, tabHash("Instructions", role)), role);
  assert.equal(selectedRole(def, hash), undefined);
  assert.equal(selectedRole(definition, "#role/%xx/tools"), undefined);
  assert.equal(selectedRole(def, "#tools"), undefined);
  assert.equal(tabHash("Entry points"), "#entry-points");
  assert.equal(selectedRole({ ...def, roles: undefined }, "#role/translator/tools"), undefined);
});
test("a role only shows its own scope and instructions, even if a sibling publishes more", () => {
  const render = (index: number) =>
    renderToStaticMarkup(React.createElement(RoleInstructions, { role: def.roles![index] }));
  const html = render(1);
  assert.match(html, /Selected paragraphs/);
  assert.match(html, /Retain dates/);
  assert.doesNotMatch(html, /Editor|Writes minutes|<details|audit|advertiser|Shopify|destination/i);
  assert.match(render(0), /No base instructions published/);
  assert.doesNotMatch(render(0), /Selected paragraphs|Retain dates/);
});

test("inline lessons and the workspace editor use the same published role file", () => {
  const resource = (folder: string, singleFile?: string) => ({
    id: "folder-" + folder, folder, singleFile, name: folder, audience: "Desk", actions: "Read", storage: "Files",
  });
  const agent = { ...def, resources: [
    resource("team"), resource("lessons_coordinator", "lessons.md"),
    resource("lessons_translator", "translation notes.md"), resource("lessons_editor"),
  ] };
  const team = "Desk & Co";
  const lesson = lessonForRole(agent, "translator", team)!;
  assert.equal(lesson.folder, "lessons_translator");
  assert.equal(lesson.file, "translation notes.md");
  const url = new URL(lesson.href, "https://example.test");
  assert.equal(url.pathname, "/workspace");
  assert.equal(url.searchParams.get("team"), team);
  assert.equal(url.searchParams.get("tab"), "files");
  const { active, file } = workspaceSelection({ team, members: [agent], tab: "files" }, url.searchParams);
  assert.equal(active?.agent, agent.id);
  assert.equal(active?.resource.folder, lesson.folder);
  assert.equal(file, lesson.file);
  assert.equal(lessonForRole(agent)?.folder, "lessons_coordinator");
  assert.equal(lessonForRole(agent, "editor"), undefined);
  assert.equal(lessonForRole(agent, "unpublished"), undefined);
});

test("tool labels keep colliding runtime names distinguishable", () => {
  const tools = [
    { name: "first__search", description: "", roleIds: ["editor"] },
    { name: "search", label: "search", description: "", roleIds: ["translator"] },
  ];
  const label = actionLabels(tools, def.roles);
  assert.equal(label(tools[0]), "Search · Editor");
  assert.equal(label(tools[1]), "Search · Translator");
  assert.equal(actionLabels(tools)(tools[0]), "Search · first__search");
  assert.equal(actionLabels(tools.slice(0, 1))(tools[0]), "Search");
});

test("one workspace entry retains the correct Eve ID in each role", () => {
  const tools = [{
    name: "read_file", description: "Read a file", roleIds: ["editor", "translator"],
    byRole: { translator: { name: "example__read_file" } },
  }];
  assert.equal(toolsForRole(tools).length, 1);
  assert.equal(toolsForRole(tools, "editor")[0].name, "read_file");
  const child = toolsForRole(tools, "translator");
  assert.equal(child[0].name, "example__read_file");
  assert.equal(child[0].description, "Read a file");
  assert.equal(actionLabels(child)(child[0]), "Read file");
});

test("tool inputs explain required fields, choices and alternative identifiers", () => {
  const html = renderToStaticMarkup(React.createElement(ToolInputs, { schema: {
    description: "Supply a URL or handle",
    properties: {
      platform: { enum: ["A", "B"] },
      handle: { type: "string", description: "Public handle" },
    },
    required: ["platform"],
  } }));
  assert.match(html, /Supply a URL or handle.*platform.*Required.*A \/ B.*handle.*Optional.*Public handle/);
});

test("a specialist never receives an inferred model", () => {
  const child = def.roles![1];
  const render = (model?: string, override?: string) => roleSettings({ ...def, model }, { ...child, model: override }).model;
  assert.equal(render(), "Unknown");
  assert.equal(render("lead"), "Unknown");
  assert.equal(render("lead", "specialist"), "specialist");
  assert.equal(render("lead", "lead"), "lead");
});

test("skills and dashboard actions are only attributed to their published roles", () => {
  const agent = {
    ...def,
    skillBundles: [{
      name: "Translate",
      description: "Use a glossary",
      guides: { translator: "Check terminology" },
      files: { "scripts/check.sh": "echo OK" },
    }],
  };
  const [editor, translator] = agent.roles!;
  const catalog = { tools: [
    { name: "meeting__record", description: "", service: "Meetings", roleIds: [editor.id] },
    { name: "listing__read", description: "", service: "Directory" },
    { name: "translate", description: "", roleIds: [translator.id] },
  ], notices: [] };
  assert.deepEqual(registeredCounts(agent, translator.id), { tools: 1, skills: 1 });
  assert.deepEqual(registeredCounts(agent, editor.id), { tools: 2, skills: 0 });
  assert.deepEqual(connectedActions(catalog, editor.id), [catalog.tools[0]]);
  assert.deepEqual(connectedActions(catalog, translator.id), []);
  assert.deepEqual(connectedActions(undefined, translator.id), []);
  assert.equal(tabHash("Skills"), "#skills");
  assert.equal(tabHash("Skills", translator), "#role/translator/skills");
});

test("Access follows declared actor IDs independently of tools and role labels", () => {
  const [editor, translator] = def.roles!;
  const grant = {actor: editor.id, resource: "Notes", actions: "Read", scope: "Team", status: ""};
  const agent = {...def, access: [grant, {...grant, actor: translator.name}]};
  assert.deepEqual(accessForRole(agent), agent.access);
  assert.deepEqual(accessForRole(agent, editor.id), [grant]);
  assert.deepEqual(accessForRole(agent, translator.id), []);
  assert.deepEqual(accessForRole(def, editor.id), []);
  assert.equal(tabHash("Access", editor), "#role/editor/access");
});

test("behavior links use catalog keys for role variants and never infer identity by suffix", () => {
  const agent: Definition = {
    ...def,
    behaviors: [{
      kind: "script", id: "save", name: "Save", trigger: "On request", roleIds: ["editor"],
      description: "Exports the notes.", source: "export.ts", tools: ["notes__publish"],
    }],
    capabilities: [
      { name: "notes__publish", description: "", roleIds: ["editor"], byRole: { editor: { name: "alias" } } },
      { name: "archive__publish", description: "", roleIds: ["editor"] },
    ],
  };
  assert.deepEqual(behaviorsForRole(agent, "editor"), agent.behaviors);
  assert.deepEqual(behaviorsForRole(agent, "translator"), []);
  const [alias, other] = toolsForRole(agent.capabilities!, "editor");
  assert.equal(alias.name, "alias");
  assert.deepEqual(behaviorsForTool(agent, toolKey(alias), "editor"), agent.behaviors);
  assert.deepEqual(behaviorsForTool(agent, toolKey(other)), []);
  assert.deepEqual(behaviorsForTool(agent, "publish"), []);
  assert.deepEqual(behaviorsForTool(agent, toolKey(alias), "translator"), []);
});

test("registered counts stay separate from live discovery and include specialist guidance once", () => {
  const agent: Definition = {
    ...def,
    capabilities: [
      ...def.capabilities!, { name: "service__check", description: "", service: "Live" },
    ],
    hasProviderTools: true, skills: ["archive", "translate"],
    skillBundles: [{ name: "translate", description: "", files: {}, guides: { translator: "Guide" } }],
  };
  assert.deepEqual(registeredCounts(agent), { tools: 3, skills: 2 });
  assert.deepEqual(registeredCounts(agent, "translator"), { tools: 1, skills: 1 });
  assert.deepEqual(registeredCounts(agent, "editor"), { tools: 2, skills: 0 });
  assert.deepEqual(registeredCounts({ ...def, capabilities: [] }), { tools: 0, skills: 0 });
  assert.equal(registeredCounts({ ...agent, catalogNotice: "Catalog unavailable" }), undefined);
});

test("profile counts separate direct skills from delegated skills and preserve unavailable counts", () => {
  const [editor, translator] = def.roles!;
  const lead = { ...editor, kind: "lead" as const };
  const helper = { ...translator, skills: ["reply", "reply"] };
  const agent = { ...def, roles: [lead, helper, { ...translator, id: "peer", kind: "agent" as const }] };
  const profile = profileCounts(agent, lead);
  assert.deepEqual(profile.counts, { tools: 2, skills: 0 });
  assert.equal(profile.delegatedSkills, true);
  assert.deepEqual(profile.specialists, [{ actor: helper, counts: { tools: 1, skills: 1 } }]);
  assert.deepEqual(profileCounts(agent, helper), {
    counts: { tools: 1, skills: 1 }, delegatedSkills: false, specialists: [],
  });
  const denied = profileCounts({ ...agent, catalogNotice: "Unavailable" }, lead);
  assert.equal(denied.counts, undefined);
  assert.equal(denied.delegatedSkills, false);
  assert.equal(denied.specialists[0].counts, undefined);
});

test("deep links beat saved selection and stale links never display the next available item", () => {
  const actions = [
    { id: "read", name: "Read a note", group: "Registered tools", keywords: "Topic" },
    { id: "write/# 1", name: "Write a note", group: "Registered tools" },
    { id: "publish", name: "Post", group: "Connected actions" },
  ];
  const position = { selected: "publish", query: "", top: 180 };
  const deep = encodeURIComponent(actions[1].id);
  assert.equal(inspect(actions, position).selected, actions[2]);
  assert.equal(inspect(actions, position, deep).selected, actions[1]);
  assert.equal(inspect(actions, { ...position, query: "topic" }, deep).selected, actions[1]);
  assert.equal(inspect(actions, { ...position, query: "topic" }).selected, actions[0]);
  assert.equal(inspect(actions, { ...position, query: "registered_tools" }).matches.length, 2);
  const revoked = actions.slice(0, 2);
  assert.equal(inspect(revoked, position).selected, actions[0]);
  assert.equal(inspect(revoked, position, "publish").missing, true);
  assert.equal(inspect(revoked, position, "publish").selected, undefined);
  assert.equal(inspect(actions, position, "%XX").missing, true);
});

test("model, thinking and context belong to the selected role only", () => {
  const [editor, child] = def.roles!;
  const agent: Definition = { ...def, settings: {
    model: "primary", modelSource: "explicit", reasoning: "high", reasoningSource: "explicit", contextWindow: 12345,
  } };
  assert.equal(roleSettings(agent, { ...editor, kind: "lead" }).reasoning, "high");
  assert.equal(roleSettings(agent, child).reasoning, "Unknown");
  assert.equal(roleSettings(agent, child).contextWindow, undefined);
  const effective = roleSettings(agent, { ...child, settings: {
    model: "primary", modelSource: "inherited", reasoningSource: "default", contextWindow: 4000,
  } });
  assert.equal(effective.reasoning, "Provider default");
  assert.equal(effective.modelSource, "Inherited from Meeting notes");
  assert.equal(effective.contextWindow, 4000);
});

test("channels, service actions and dashboard discovery respect the published role IDs", () => {
  const [editor, child] = def.roles!;
  const agent: Definition = { ...def, hasProviderTools: true, integrations: [
    { id: "chat", kind: "channel", name: "Chat", status: "configured", roleIds: [editor.id] },
    { id: "review", kind: "service", name: "Reviews", status: "unknown", mcp: true, roleIds: [child.id] },
    { id: "files", kind: "service", name: "Files", status: "configured" },
  ] };
  assert.deepEqual(integrationsForRole(agent, editor).map(i => i.id), ["chat", "files"]);
  assert.deepEqual(integrationsForRole(agent, child).map(i => i.id), ["review", "files"]);
  assert.equal(usesDashboardActions(agent, child), true);
  assert.equal(usesDashboardActions(agent, editor), false);
  assert.deepEqual(integrationsForRole(agent, { ...editor, id: "Editor" }).map(i => i.id), ["files"]);
});
