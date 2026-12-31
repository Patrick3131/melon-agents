import test from "node:test";
import assert from "node:assert/strict";
import type { AgentInfoResult } from "eve/client";
import web from "../../agents/web-researcher/definition";
import workflow from "@melon/agent-runtime/workflow";
import audit from "@melon/ad-destination-audit/definition";
import { brandPartner } from "@melon/brand-partner/definition";
import { specialistPrompt } from "@melon/brand-partner/prompt";
import { projectEve, isInspection, publicDefinition } from "../../apps/backend/src/eve-catalog";
import { workspaceGuides } from "../../apps/backend/src/workspace/guides";

test("workspace guides suggest only the selected agent’s folders", () => {
  const partner = workspaceGuides("brand-partner");
  const auditFiles = workspaceGuides("ad-destination-audit");
  assert.match(partner["AGENTS.md"], /creators\//);
  assert.doesNotMatch(partner["AGENTS.md"], /advertisers\//);
  assert.match(auditFiles["AGENTS.md"], /advertisers\//);
  assert.doesNotMatch(auditFiles["AGENTS.md"], /creators\//);
  assert.equal(partner["CONTEXT.md"], auditFiles["CONTEXT.md"]);
  assert.deepEqual(workspaceGuides("unknown"), {});
});

const agent = brandPartner(async () => {
  throw Error("Inspection must not call the agent");
});
function info(dynamic: string[] = []) {
  return {
    agent: { model: { id: "live-model" }, appRoot: "fixture-private" },
    instructions: { static: [{ content: "fixture-private instructions" }] },
    connections: [{ url: "fixture-private URL" }],
    tools: {
      static: [
        {
          name: "new_tool",
          description: "Fresh",
          owner: { kind: "application" },
          inputSchema: { type: "object" },
        },
        {
          name: "fixture-internal",
          description: "fixture-private",
          owner: { kind: "framework" },
        },
      ],
      dynamic: dynamic.map((slug) => ({ slug })),
    },
    skills: { static: [{ name: "editing", markdown: "fixture-private" }] },
    subagents: {
      local: [
        { name: "partner__brand_research", description: "Actual brand description" },
        { name: "new_specialist", description: "New role" },
      ],
    },
  } as unknown as AgentInfoResult;
}
test("a new Eve tool and specialist appear without a second catalog registration", () => {
  const def = projectEve(agent.definition, {}, info());
  assert.equal(def.model, "live-model");
  assert.equal(def.workspace, false);
  assert.deepEqual(def.skills, ["editing"]);
  assert.deepEqual(
    def.roles?.map((r) => r.id),
    ["coordinator", "partner__brand_research", "new_specialist"],
  );
  assert.deepEqual(def.capabilities?.map(tool => tool.name), ["new_tool", "partner__brand_research", "new_specialist"]);
  assert.deepEqual(def.capabilities?.slice(0, 1), [
    {
      name: "new_tool",
      description: "Fresh",
      schema: { type: "object" },
      roleIds: ["coordinator"],
    },
  ]);
  assert.doesNotMatch(JSON.stringify(def), /fixture-private|fixture-internal/);
});
test("supplements only decorate installed Eve roles and dynamic resolvers", () => {
  const view = info(["partner__roster", "unknown"]);
  const tool = view.tools.static[0];
  const def = projectEve(agent.definition, agent.eve!, {
    ...view,
    tools: {
      ...view.tools,
      static: [...view.tools.static, { ...tool, name: "partner__local" }, { ...tool, name: "audit__other" }],
    },
  });
  assert.deepEqual(
    def.roles?.map((r) => r.id),
    ["coordinator", "brand"],
  );
  assert.equal(def.roles?.[1].systemInstructions, specialistPrompt("brand"));
  assert.equal(def.roles?.[1].description, "Actual brand description");
  assert.deepEqual(
    def.capabilities?.filter((t) => t.roleIds?.includes("coordinator")).map((t) => t.name),
    ["new_tool", "partner__local", "partner__brand_research", "partner__roster"],
  );
  assert.ok(def.capabilities?.find(t => t.name === "partner__roster")?.schema?.properties);
});
test("non-Eve workflows retain their catalog and inspection rejects unrelated requests", async () => {
  assert.equal(await publicDefinition({ agent: { ...agent, eve: undefined } }), agent.definition);
  assert.equal(isInspection(new Request("http://localhost/eve/v1/info")), false);
  assert.equal(
    isInspection(new Request("http://localhost/eve/v1/session", { method: "POST" })),
    false,
  );
});

test("only reviewed application system prompts appear, separately from usage guidance", () => {
  const snapshot = info();
  const entry = {
    logicalPath: "instructions.md",
    owner: { kind: "application" },
    role: "system",
    content: "Actual system text",
  };
  const fixture = {
    ...snapshot,
    instructions: {
      static: [
        entry,
        { ...entry, logicalPath: "private.md", content: "fixture-private" },
        { ...entry, owner: { kind: "framework" }, content: "fixture-private" },
        { ...entry, role: "user", content: "fixture-private" },
      ],
      dynamic: [{ slug: "fixture-private" }],
    },
  } as unknown as AgentInfoResult;
  const def = projectEve(agent.definition, { publicSystemPaths: ["instructions.md"] }, fixture);
  assert.equal(def.roles?.[0].systemInstructions, entry.content);
  assert.equal(def.instructions, agent.definition.instructions);
  assert.doesNotMatch(JSON.stringify(def), /fixture-private/);
  assert.equal(projectEve(agent.definition, {}, fixture).roles?.[0].systemInstructions, undefined);
});

test("audit sessions publish both system prompts and exclude partnership specialists", () => {
  const view = info(["audit__assessment", "audit__delegate", "partner__roster"]);
  const mixed = {
    ...view,
    subagents: { ...view.subagents, local: [...view.subagents.local, { name: "audit__investigator" }] },
  } as AgentInfoResult;
  const def = projectEve(audit.definition, audit.eve!, mixed);
  assert.deepEqual(
    def.roles?.map((r) => r.id),
    ["lead", "delegate"],
  );
  assert.ok(def.capabilities?.some(t => t.name === "audit__delegate"));
  assert.ok(!def.capabilities?.some(t => t.name === "audit__investigator"));
  assert.ok(def.roles?.every((r) => r.systemInstructions?.includes("submit_assessment")));
  assert.ok(!def.capabilities?.some((t) => t.name.startsWith("partner__")));
  assert.ok(
    !projectEve(agent.definition, agent.eve!, mixed).roles?.some((r) => r.id === "investigator"),
  );
});

test("workspace tools are conditional and shared by registered host roles", () => {
  const def = projectEve(agent.definition, agent.eve!, info(["files"]));
  assert.equal(def.workspace, true);
  for (const name of ["bash", "read_file", "write_file", "edit_file", "grep", "glob"]) {
    const tool = def.capabilities?.find((t) => t.name === name);
    assert.deepEqual(tool?.roleIds, ["coordinator", "brand"]);
    assert.deepEqual(tool?.byRole, { brand: { name: "partner__" + name } });
    assert.equal(def.capabilities?.filter(t => t.name.split("__").at(-1) === name).length, 1);
    assert.ok(tool?.conditional && tool.schema?.properties);
  }
});

test("an isolated specialist has no workspace tools in the catalog", () => {
  const def = projectEve(agent.definition, { ...agent.eve, subagents: { brand_research: { id: "brand", workspace: "none" } } }, info(["files"]));
  for (const name of ["read_file", "bash", "write_file"])
    assert.deepEqual(def.capabilities?.find(item => item.name === name)?.roleIds, ["coordinator"]);
});

test("inherited file access uses ordinary editing without separate save tools", async () => {
  const def = projectEve(agent.definition, { ...agent.eve, subagents: { ...agent.eve?.subagents, brand_research: { id: "brand", workspace: "inherit" } } },
    info(["files"]));
  const tool = (name: string) => def.capabilities?.find(item => item.name === name);
  for (const name of ["bash", "edit_file", "write_file"])
    assert.ok(tool(name)?.roleIds?.includes("brand"));
  assert.ok(!tool("save_lessons") && !tool("save_document"));
});

test("Session views and the product catalog discover the same native specialists and tools", async () => {
  const { sessionDefinitions } = await import("@melon/agent-contract/eve");
  const source = info();
  const native = { ...source, instructions: { ...source.instructions, static: [] } };
  const [lead, ...children] = sessionDefinitions(native, "Session coordinator");
  assert.equal(lead.id, "coordinator");
  assert.deepEqual(children.map(child => child.id), ["partner__brand_research", "new_specialist"]);
  assert.deepEqual(lead.agentIds, children.map(child => child.id));
  assert.deepEqual(lead.capabilities?.map(tool => tool.name), ["new_tool", "partner__brand_research", "new_specialist"]);
  assert.equal(lead.workspace, false);
  assert.equal(JSON.stringify(lead).includes("fixture-private"), false);
});

test("published prompts reference local tool names across mounts", () => {
  const view = info(["files"]);
  const local = ["brand", "contact", "creator"].map(role => ({
    ...view.subagents.local[0]!, name: "partner__" + role + "_research",
  }));
  const def = projectEve(agent.definition, agent.eve!, {
    ...view, subagents: { ...view.subagents, local },
  });
  for (const role of def.roles!) {
    assert.doesNotMatch(role.systemInstructions!, /partner__/i);
    assert.match(role.systemInstructions!, /\/workspace\/documents/);
  }
  const contact = def.roles!.find(role => role.id === "contact")!.systemInstructions!;
  for (const name of ["contact_enrichment", "verify_email", "crawl_interact"]) {
    const installed = agent.definition.capabilities?.some(tool => tool.name === name);
    assert.equal(contact.includes(name), Boolean(installed), name);
  }
});

test("research providers are available only on specialist roles", () => {
  const view = projectEve(agent.definition, agent.eve!, info());
  for (const name of ["ad_library", "reddit", "web_answer", "youtube_search", "youtube_channel", "social_profile"]) {
    const matches = (view.capabilities ?? []).filter(t => t.name === name);
    assert.equal(matches?.length, 1, name);
    assert.deepEqual(matches[0].roleIds, ["brand"]);
    if (name === "ad_library") assert.ok(matches[0].schema?.properties);
  }
  assert.ok(!view.capabilities?.some(t => t.name === "partner__discover_identity" || t.name === "partner__roster"));
});

test("dynamic researchers appear once on the coordinator with Eve continuation inputs", () => {
  const snapshot = info();
  const child = { ...snapshot.subagents.local[0]!, configResolver: { ...snapshot.subagents.local[0]!, slug: "brand_research" } };
  const view = projectEve(agent.definition, agent.eve!, {
    ...snapshot, subagents: { ...snapshot.subagents, local: [child] },
  });
  const matches = view.capabilities?.filter(tool => tool.name === "partner__brand_research");
  assert.equal(matches?.length, 1);
  assert.deepEqual(matches[0].roleIds, ["coordinator"]);
  assert.deepEqual(matches[0].schema?.required, ["message"]);
  assert.ok(Object.hasOwn(matches[0].schema?.properties as object, "taskId"));
});

test("Code Mode belongs to the specialists and raw search is absent", () => {
  const view = projectEve(agent.definition, agent.eve!, info(["files"]));
  assert.deepEqual(view.capabilities?.find(t => t.name === "workflow")?.roleIds, ["brand"]);
  assert.ok(!view.capabilities?.some(t => t.name.includes("searxng")));
});

test("a new agent uses the shared surfaces without a dashboard registration", async () => {
  const { defineAgent, validateResults } = await import("@melon/agent-contract");
  const { catalogEntry } = await import("../../apps/backend/src/eve-catalog");
  const { makeCatalog } = await import("../../apps/backend/src/catalog");
  const { agentViews } = await import("../agent-views.config");
  const { slackConversations } = await import("@melon/agent-runtime/slack");
  const { localToolName, toolLabel } = await import("@melon/agent-runtime/inspection");
  const { z } = await import("zod");
  const input = z.object({ sku: z.string() });
  const sample = defineAgent({
    meta: { id: "inventory", name: "Inventory", description: "Check stock", version: "1" },
    eve: { mount: "inventory", dynamicTools: { lookup: { lookup: { description: "Check stock", inputSchema: input } } } },
    input, output: z.object({ count: z.number() }), example: { sku: "blue" },
    async run(value, context) {
      await context?.report("stock", "Stock checked", { kind: "decision", input: value });
      return { count: 0 };
    },
  });
  const config = () => ({ team: "T111", users: ["U111"], route: "/fixture" });
  const entry: import("@melon/agent-runtime/host").Installation = {
    agent: sample, slack: config, scheduleTool: "inventory_tasks",
    conversations: { ...slackConversations(config, "inventory"), dashboardChat: true, toolLabels: { lookup: "Stock" } },
    sharedWorkspace: { id: "stock", label: "Stock", audience: "team" },
    results: async () => [{ id: "stock", name: "Stock", columns: [{ id: "count", label: "Count", type: "number" }], rows: [[0]] }],
  };
  const fixture = info(["inventory__lookup", "files"]);
  const projected = projectEve(sample.definition, sample.eve!, {
    ...fixture,
    subagents: { ...fixture.subagents, local: fixture.subagents.local.map(child => ({ ...child, name: "inventory__reader" })).slice(0, 1) },
  });
  const transports = ["inventory_tasks", "other_clock"];
  const def = catalogEntry({
    ...projected,
    capabilities: [...(projected.capabilities ?? []), ...transports.map(name => ({ name, description: "Private" }))],
  }, entry, true, [entry, { agent: audit, workspaceSchedules: { adapter: "other_clock", audience: "team" } }]);
  assert.ok(!def.capabilities?.some(tool => transports.includes(tool.name)));
  assert.ok(def.capabilities?.some(tool => tool.name === "new_tool"));
  assert.equal(agentViews.has(def.id), false);
  assert.equal(makeCatalog([sample]).get(def.id), sample);
  assert.throws(() => makeCatalog([sample, { ...sample, definition: { ...def, id: "another" } }]), /mount/);
  assert.ok(def.dashboardChat && def.sharedWorkspace && def.workspace && def.hasResults && def.scheduling);
  assert.equal(def.scheduling.state, "ready");
  const checks = { ...entry, scheduleTool: undefined, scheduling: { state: "checks_only" as const } };
  assert.equal(catalogEntry(projected, checks, true).scheduling, undefined);
  const status = async () => ({ title: "Check", state: "Idle", items: [] });
  assert.equal(catalogEntry(projected, { ...checks, status }, true).scheduling?.state, "checks_only");
  assert.equal(catalogEntry(projected, { ...checks, status }, false).scheduling, undefined);
  assert.equal(catalogEntry(projected, { ...entry, scheduleTool: undefined, status }, true).scheduling, undefined);
  assert.equal(entry.conversations?.describe?.("T111/C222/1234567890.123/U111")?.source, "Slack");
  assert.ok(def.roles?.some(role => role.id === "reader"));
  const lookup = def.capabilities?.find(tool => tool.name === "inventory__lookup");
  assert.equal(lookup?.label, "Stock");
  assert.deepEqual(lookup?.roleIds, ["coordinator"]);
  assert.deepEqual(lookup?.schema, z.toJSONSchema(input, { io: "input" }));
  assert.equal(localToolName("inventory__lookup", "inventory"), "lookup");
  assert.equal(localToolName("inventory__remote__lookup", "inventory"), "remote__lookup");
  assert.equal(localToolName("elsewhere__lookup", "inventory"), "elsewhere__lookup");
  assert.equal(toolLabel("inventory__lookup", "inventory", { lookup: "Stock" }), "Stock");
  assert.equal(toolLabel("elsewhere__lookup", "inventory", { lookup: "Stock" }), undefined);
  const history: string[] = [];
  assert.deepEqual(await sample.run(sample.validate(def.example), {
    report: async key => { history.push(key); },
  }), { count: 0 });
  assert.deepEqual(history, ["stock"]);
  assert.equal(validateResults(await entry.results!(async () => []))[0].rows[0][0], 0);
  assert.equal(def.scheduling?.state, "ready");
  const setup = catalogEntry(projected, { ...entry, scheduling: { state: "setup_required" } }, true);
  assert.equal(setup.scheduling?.state, "setup_required");
  const bare = catalogEntry(sample.definition, { agent: sample }, true);
  assert.ok(!bare.hasResults && !bare.dashboardChat && !bare.sharedWorkspace && !bare.scheduling);
  const remote = catalogEntry(projected, entry, false);
  assert.ok(!remote.hasResults && !remote.dashboardChat && !remote.scheduling);
});

test("model overrides use local Eve names even when the dashboard role ID differs", () => {
  const models = { lead: "lead-model", subagents: { brand_research: "brand-model" } };
  const def = projectEve(agent.definition, { ...agent.eve, models }, info());
  assert.equal(def.model, "lead-model");
  assert.equal(def.roles?.find(role => role.id === "brand")?.model, "brand-model");
  assert.equal(projectEve(agent.definition, { ...agent.eve, models: { subagents: {} } }, info()).roles?.[1].model, undefined);
});

test("behavior links bind the current installation and role even if lead and specialist actions share a local name", () => {
  const behavior = { kind: "script" as const, trigger: "On request", source: "fixture.ts", name: "Write",
    description: "", tools: ["publish"] };
  const input = { "~standard": { jsonSchema: { input: () => ({}) } } };
  const tool = { description: "Publish", inputSchema: input, condition: "Requires an assignment." };
  const projected = projectEve({
    ...agent.definition,
    behaviors: [
      { ...behavior, id: "a", roleIds: ["coordinator"] },
      { ...behavior, id: "b", roleIds: ["brand_research"] },
      { ...behavior, id: "c", roleIds: ["coordinator", "brand_research"] },
      { ...behavior, id: "d", roleIds: ["unknown"] },
    ],
  }, {
    mount: "partner", specialistTools: { publish: tool }, dynamicTools: { publish: { publish: { ...tool, deferred: true } } },
  }, info(["partner__publish"]));
  assert.deepEqual(projected.behaviors?.map(b => b.tools), [["partner__publish"], ["publish"], ["publish", "partner__publish"], []]);
  assert.equal(projected.capabilities?.find(t => t.name === "publish")?.condition, tool.condition);
  assert.equal(projected.capabilities?.find(t => t.name === "partner__publish")?.deferred, true);
  assert.ok(!projected.capabilities?.find(t => t.name === "publish")?.deferred);
});

test("the tool preview follows each installed role and stays out of the directory", () => {
  const options = { subagents: { new_specialist: { workspace: "none" as const } },
    specialistTools: { workflow: { ...workflow, roleIds: ["new_specialist"] } } };
  const view = info(["files"]);
  const profile = projectEve(agent.definition, options, view, "profile", true);
  const [lead, inherited, isolated] = profile.roles!;
  assert.deepEqual(inherited.toolProfile?.scripts, ["Python 3", "JavaScript"]);
  assert.match(lead.toolProfile!.guidance, /Delegate/);
  assert.match(inherited.toolProfile!.guidance, /python3/);
  assert.match(inherited.toolProfile!.guidance, /SQLite/);
  assert.doesNotMatch(inherited.toolProfile!.guidance, /Delegate|Workflow/);
  assert.equal(isolated.toolProfile?.scripts, undefined);
  assert.match(isolated.toolProfile!.guidance, /Workflow/);
  assert.doesNotMatch(isolated.toolProfile!.guidance, /python3|SQLite|Delegate/);
  assert.ok(projectEve(agent.definition, options, view, "directory").roles?.every(role => !role.toolProfile));
});

test("standalone scripts use a session sandbox without team storage", () => {
  const view = info(["files", "research__bash", "research__read_file"]);
  const profile = projectEve(web.definition, web.eve!, view);
  assert.equal(profile.workspace, false);
  assert.deepEqual(profile.roles![0].toolProfile?.scripts, ["Python 3", "JavaScript"]);
  assert.match(profile.roles![0].toolProfile!.guidance, /scratch/);
  assert.ok(!profile.capabilities?.some(t => ["workspace_database", "write_file", "edit_file"].includes(t.name)));
  assert.equal(projectEve(web.definition, web.eve!, info(["files"])).roles![0].toolProfile?.scripts, undefined);
});
