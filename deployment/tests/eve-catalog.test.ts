import test from "node:test";
import assert from "node:assert/strict";
import type { AgentInfoResult } from "eve/client";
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
  assert.deepEqual(def.capabilities, [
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
  const def = projectEve(agent.definition, agent.eve!, info(["partner__roster", "unknown"]));
  assert.deepEqual(
    def.roles?.map((r) => r.id),
    ["coordinator", "brand"],
  );
  assert.equal(def.roles?.[1].systemInstructions, specialistPrompt("brand"));
  assert.equal(def.roles?.[1].description, "Actual brand description");
  assert.deepEqual(
    def.capabilities?.filter((t) => t.roleIds?.includes("coordinator")).map((t) => t.name),
    ["new_tool", "partner__roster"],
  );
  assert.ok(def.capabilities?.[1].schema?.properties);
});
test("non-Eve workflows retain their catalog and inspection rejects unrelated requests", async () => {
  assert.equal(await publicDefinition({ ...agent, eve: undefined }), agent.definition);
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
  assert.match(def.instructions!, /Mention the assistant/);
  assert.doesNotMatch(JSON.stringify(def), /fixture-private/);
  assert.equal(projectEve(agent.definition, {}, fixture).roles?.[0].systemInstructions, undefined);
});

test("audit sessions publish both system prompts and exclude partnership specialists", () => {
  const view = info(["audit__assessment", "audit__delegate", "partner__discover_identity", "partner__research_partnership"]);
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
  assert.ok(def.roles?.every((r) => r.systemInstructions?.includes("submit_assessment")));
  assert.ok(!def.capabilities?.some((t) => t.name === "partner__research_partnership"));
  assert.ok(
    !projectEve(agent.definition, agent.eve!, mixed).roles?.some((r) => r.id === "investigator"),
  );
});

test("research tools appear only on installed specialist roles", () => {
  const view = projectEve(agent.definition, agent.eve!, info());
  const ads = view.capabilities?.find((t) => t.name === "partner__ad_library");
  assert.deepEqual(ads?.roleIds, ["brand"]);
  assert.ok(ads?.schema?.properties);
  assert.ok(view.capabilities?.some((t) => t.name === "partner__reddit"));
  assert.ok(!view.capabilities?.some((t) => t.name === "partner__roster"));
});

test("workspace tools are conditional and shared by registered host roles", () => {
  const def = projectEve(agent.definition, agent.eve!, info(["files"]));
  assert.equal(def.workspace, true);
  for (const name of ["bash", "read_file", "write_file", "edit_file", "grep", "glob"]) {
    const tool = def.capabilities?.find((t) => t.name === name);
    assert.deepEqual(tool?.roleIds, ["coordinator"]);
    assert.deepEqual(def.capabilities?.find(t => t.name === "partner__" + name)?.roleIds, ["brand"]);
    assert.ok(tool?.conditional && tool.schema?.properties);
  }
});

test("Studio and the product catalog discover the same native specialists and tools", async () => {
  const { sessionDefinitions } = await import("@melon/agent-contract/eve");
  const source = info();
  const native = { ...source, instructions: { ...source.instructions, static: [] } };
  const [lead, ...children] = sessionDefinitions(native, "Studio coordinator");
  assert.equal(lead.id, "coordinator");
  assert.deepEqual(children.map(child => child.id), ["partner__brand_research", "new_specialist"]);
  assert.deepEqual(lead.agentIds, children.map(child => child.id));
  assert.deepEqual(lead.capabilities?.map(tool => tool.name), ["new_tool"]);
  assert.equal(lead.workspace, false);
  assert.equal(JSON.stringify(lead).includes("fixture-private"), false);
});
