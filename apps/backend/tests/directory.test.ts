import assert from "node:assert/strict";
import { test } from "node:test";
import type { Installation } from "@melon/agent-runtime/host";
import { projectEve } from "@melon/agent-contract/eve";
import { projectEve as projectHost } from "../src/eve-catalog";
import { mcpService } from "@melon/agent-runtime/mcp-service";
import { directoryEntry, readCatalog } from "../src/directory";

function install(id: string): Installation {
  return {
    agent: {
      definition: {
        id, name: "Reader", description: "Read inventory", version: "1",
        groups: ["North", "South"], agentIds: ["shipping"], examples: ["Find a parcel"],
        skills: ["lookup"], roles: [{
          id: "staff", kind: "delegate", name: "Staff", description: "Inspect orders",
          activation: "As needed", skills: ["parcel-triage"], systemInstructions: "profile-only instructions",
        }],
        conversation: { field: "prompt", placeholder: "Ask" },
        example: { prompt: "profile-only input" }, inputSchema: { name: "profile-only schema" }, outputSchema: {},
        capabilities: [{ name: "inspect", description: "profile-only tool" }],
      },
      validate: String, prepare: () => [], run: async input => input, finish: values => values,
    },
    skillBundles: [{ name: "receiving", description: "Receive shipments", guides: {},
      files: { "guide.md": "profile-only document" } }],
  };
}

const origin = "http://127.0.0.1";
function request(search: string, local = true) {
  return new Request(origin + "/api/catalog?" + search, {
    headers: local ? { origin, "x-melon-workbench": "dashboard" } : {},
  });
}

test("summary uses published search metadata and live grants without opening private content", async t => {
  const prior = process.env.MELON_WORKBENCH;
  t.after(() => {
    if (prior === undefined) delete process.env.MELON_WORKBENCH;
    else process.env.MELON_WORKBENCH = prior;
  });
  process.env.MELON_WORKBENCH = "local";
  let allow = true;
  const entry = install("reader");
  const other = install("shipping");
  let reads = 0;
  let checks = 0;
  entry.connections = async () => { reads++; return { tools: [], notices: [] }; };
  entry.resources = [{
    id: "items", name: "Local list", actions: "Read", audience: "Team", storage: "Inventory",
    available: () => allow, read: async () => { reads++; throw Error("reading content"); },
  }];
  entry.sharedWorkspace = { id: "team", label: "Team", audience: "Team", knowledge: [{
    id: "data", label: "Local files", access: caller => caller.kind === "dashboard" && caller.mode === "local" && allow ? "read" : null,
    open: () => { reads++; throw Error("opening content"); },
  }] };
  other.resources = [{ ...entry.resources[0], available: () => { checks++; return false; } }];
  const installed = [entry, other];
  const summaries = await readCatalog(request("summary=1"), installed);
  const summary = summaries?.[0];
  assert.ok(summary);
  assert.deepEqual(summary.examples, ["Find a parcel"]);
  assert.deepEqual(summary.groups, ["North", "South"]);
  assert.deepEqual(summary.agentIds, ["shipping"]);
  assert.deepEqual(summary.skills, ["lookup", "receiving"]);
  assert.equal(summary.roles?.[0].name, "Staff");
  assert.deepEqual(summary.roles?.[0].skills, ["parcel-triage"]);
  assert.deepEqual(summary.resources?.map(r => r.name), ["Local list", "Local files", "Reader documents"]);
  assert.doesNotMatch(JSON.stringify(summaries), /profile-only/);
  assert.equal(checks, 1);
  const selected = await readCatalog(request("agent=reader"), installed);
  assert.equal(selected?.length, 1);
  assert.equal(selected?.[0].roles?.[0].systemInstructions, "profile-only instructions");
  assert.equal(selected?.[0].skillBundles?.[0].files["guide.md"], "profile-only document");
  assert.equal(checks, 1, "loading a profile should not evaluate other readers");
  assert.equal(await readCatalog(request("agent=missing"), installed), undefined);
  assert.equal(await readCatalog(request("summary=bad"), installed), undefined);
  assert.equal(await readCatalog(request("summary=1&summary=0"), installed), undefined);
  for (const search of ["summary=1", "agent=reader"]) {
    assert.doesNotMatch(JSON.stringify(await readCatalog(request(search, false), installed)), /Local list|Local files|Reader documents|working_documents/);
  }
  allow = false;
  assert.deepEqual((await readCatalog(request("summary=1"), installed))?.[0].resources?.map(r => r.folder), ["working_documents"]);
  assert.equal(reads, 0);
});

test("directory projects the live roster without reading Eve instructions or converting tool schemas", () => {
  const info = {
    agent: {}, tools: { dynamic: [{ slug: "files" }], get static() { throw Error("tools"); } },
    subagents: { local: [{ name: "a__staff", description: "Check" }, { name: "b__other" }] },
    get instructions() { throw Error("instructions"); },
    skills: { static: [{ name: "inventory" }] },
  } as unknown as Parameters<typeof projectEve>[2];
  const def = install("reader").agent.definition;
  const projected = directoryEntry(projectEve(def, { mount: "a" }, info, {}, "directory"));
  assert.deepEqual(projected.roles?.map(r => r.id), ["coordinator", "staff"]);
  assert.deepEqual(projected.skills, ["inventory"]);
  assert.equal(projected.workspace, true);
  assert.doesNotMatch(JSON.stringify(projected), /profile-only/);
});

test("both catalog views describe installed channels without exposing credentials or querying providers", async t => {
  const saved = process.env;
  t.after(() => { process.env = saved; });
  process.env = { MELON_WORKBENCH: "local" };
  const entry = install("reader");
  entry.conversations = { dashboardChat: true };
  entry.slack = () => ({
    route: "/private", team: "private-team", users: ["private-user"],
    botToken: "private-token", signingSecret: "private-secret",
  });
  let requests = 0;
  entry.connections = mcpService({
    id: "archive", name: "Archive", description: "Search", setup: "Authorize", operations: ["search"],
    config() { requests++; throw Error("Must not load grants"); },
  }).catalog("reader", ["staff"]);
  entry.integrations = () => [{
    id: "courier", name: "Courier", kind: "channel", roleIds: ["coordinator"],
    status: "unavailable", secret: "private-configuration",
  }];
  for (const search of ["summary=1", "agent=reader"]) {
    const [response] = (await readCatalog(request(search), [entry]))!;
    assert.deepEqual(response.integrations?.map(i => [i.id, i.status, i.roleIds, i.mcp]), [
      ["dashboard", "configured", ["coordinator"], undefined],
      ["slack", "configured", ["coordinator"], undefined],
      ["archive", "unknown", ["staff"], true],
      ["courier", "unavailable", ["coordinator"], undefined],
    ]);
    assert.doesNotMatch(JSON.stringify(response), /private/);
    const [outside] = (await readCatalog(request(search, false), [entry]))!;
    assert.equal(outside.integrations, undefined);
  }
  assert.equal(requests, 0);
  entry.slack = () => ({ route: "/", users: [] });
  const [unconfigured] = (await readCatalog(request("summary=1"), [entry]))!;
  assert.equal(unconfigured.integrations?.find(i => i.id === "slack")?.status, "not-configured");
});

test("host projects settings by Eve slug before mapping role IDs and keeps schemas out of summaries", t => {
  const saved = process.env;
  t.after(() => { process.env = saved; });
  process.env = {};
  const def = install("reader").agent.definition;
  const options = { mount: "reader", models: { lead: "provider/model", subagents: { worker: undefined } },
    subagents: { worker: { id: "staff" } } };
  const info = {
    agent: { model: {} }, tools: { dynamic: [], static: [{
      name: "reader__search", owner: { kind: "application" }, description: "Search", requiresApproval: true,
      outputSchema: { type: "string" }, logicalPath: "tools/search.ts",
    }] },
    subagents: { local: [{ name: "reader__worker" }, { name: "reader__other" }] },
    instructions: { static: [] }, skills: { static: [] },
  } as unknown as Parameters<typeof projectEve>[2];
  const profile = projectHost(def, options, info);
  const summary = directoryEntry(projectHost(def, options, info, "directory"));
  for (const view of [profile, summary]) {
    assert.equal(view.settings?.model, "provider/model");
    assert.deepEqual(view.roles?.map(r => [r.id, r.settings?.modelSource]),
      [["coordinator", "explicit"], ["staff", "inherited"], ["other", undefined]]);
  }
  assert.equal(summary.capabilities, undefined);
  assert.equal(profile.capabilities?.[0].source, "tools/search.ts");
  assert.deepEqual(profile.capabilities?.[0].outputSchema, { type: "string" });
  assert.match(profile.capabilities?.[0].limitations ?? "", /approval/);
});

test("connection management requires the local operator and a registered service on the chosen agent", async t => {
  const {manageConnection} = await import("../src/connection");
  const prior = process.env.MELON_WORKBENCH;
  t.after(() => {
    if (prior === undefined) delete process.env.MELON_WORKBENCH;
    else process.env.MELON_WORKBENCH = prior;
  });
  const reader = install("reader");
  const manage = t.mock.fn(async () => ({status: "disconnected" as const}));
  reader.connections = Object.assign(async () => ({tools: [], notices: []}), {
    integration: { id: "books", name: "Library", kind: "service" as const, status: "unknown" as const },
    manage,
  });
  function act(id = "books", source = origin, agent = "reader", command: object = {action:"disconnect"}) {
    return manageConnection(new Request(origin + "/api/connections/" + id, {
      method:"POST", headers:{origin:source,"content-type":"application/json","x-melon-workbench":"dashboard"},
      body:JSON.stringify({agent, command}),
    }), id, [reader,install("other")]);
  }
  process.env.MELON_WORKBENCH = "private";
  assert.equal((await act()).status,404);
  process.env.MELON_WORKBENCH = "local";
  assert.equal((await act("other")).status,404);
  assert.equal((await act("books","https://wrong.test")).status,404);
  assert.equal((await act("books",origin,"other")).status,404);
  assert.equal((await act("books",origin,"reader",{action:"disconnect",token:"forged"})).status,404);
  assert.equal(manage.mock.callCount(),0);
  assert.equal((await act()).status,200);
  assert.equal(manage.mock.callCount(),1);
});
