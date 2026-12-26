import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Definition } from "@melon/agent-contract";
import { accessForRole, behaviorsForRole, behaviorsForTool, ToolInputs, RoleInstructions, RoleModel, rolePanels, selectedRole, tabHash, toolLabel, toolsForRole } from "../components/agents/agent-roles";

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
test("role pages only include instructions and applicable tools", () => {
  const translator = def.roles![1];
  assert.deepEqual(rolePanels(def, translator), ["Instructions", "Tools"]);
  assert.deepEqual(rolePanels({ ...def, capabilities: [] }, translator), ["Instructions"]);
  assert.deepEqual(rolePanels({ ...def, hasProviderTools: true, capabilities: [] }, translator), [
    "Instructions",
    "Tools",
  ]);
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

test("tool labels keep colliding runtime names distinguishable", () => {
  const tools = [{ name: "first__search" }, { name: "second__search" }, { name: "grep" }];
  assert.equal(toolLabel("first__search", tools), "first__search");
  assert.equal(toolLabel("first__search", tools.slice(0, 1)), "search");
  assert.equal(toolLabel("grep", tools), "grep");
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
  assert.equal(toolLabel(child[0].name, child), "read_file");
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

test("role model labels distinguish inherited models from explicit choices", () => {
  const child = def.roles![1];
  const render = (model?: string, override?: string) => renderToStaticMarkup(
    React.createElement(RoleModel, { def: { ...def, model }, role: { ...child, model: override } }),
  );
  assert.equal(render(), "");
  assert.equal(render("lead"), "lead (inherited)");
  assert.equal(render("lead", "specialist"), "specialist");
  assert.equal(render("lead", "lead"), "lead");
});

test("the Skills tab follows the roles with published guides", () => {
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
  assert.ok(rolePanels(agent, translator).includes("Skills"));
  assert.ok(!rolePanels(agent, editor).includes("Skills"));
  assert.equal(tabHash("Skills"), "#skills");
  assert.equal(tabHash("Skills", translator), "#role/translator/skills");
});

test("Access follows declared actor IDs independently of tools and role labels", () => {
  const [editor, translator] = def.roles!;
  const grant = {actor: editor.id, resource: "Notes", actions: "Read", scope: "Team", status: ""};
  const agent = {...def, access: [grant, {...grant, actor: translator.name}]};
  assert.deepEqual(accessForRole(agent), agent.access);
  assert.deepEqual(accessForRole(agent, editor.id), [grant]);
  assert.ok(rolePanels(agent, editor).includes("Access"));
  assert.ok(!rolePanels(agent, translator).includes("Access"));
  assert.ok(!rolePanels(def, editor).includes("Access"));
  assert.equal(tabHash("Access", editor), "#role/editor/access");
});

test("System links follow explicit behavior roles and unambiguous mounted tool names", () => {
  const shared = { kind: "script" as const, id: "export", name: "Export", trigger: "On request",
    description: "Exports the notes.", source: "export.ts", tools: ["publish"] };
  const editor = { ...shared, id: "save", roleIds: ["editor"] };
  const agent = { ...def, behaviors: [shared, editor], capabilities: [
    { name: "notes__publish", description: "", roleIds: ["editor"] },
  ] };
  assert.deepEqual(behaviorsForRole(agent), [shared, editor]);
  assert.deepEqual(behaviorsForRole(agent, "editor"), [editor]);
  assert.ok(rolePanels(agent, def.roles![0]).includes("System"));
  assert.ok(!rolePanels(agent, def.roles![1]).includes("System"));
  assert.equal(tabHash("System", def.roles![0]), "#role/editor/system");
  assert.deepEqual(behaviorsForTool(agent, "notes__publish", "editor"), [editor]);
  agent.capabilities.push({ name: "archive__publish", description: "", roleIds: ["editor"] });
  assert.deepEqual(behaviorsForTool(agent, "notes__publish"), []);
});
