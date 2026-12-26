import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceResources } from "@melon/agent-runtime/host";
import { collections } from "../../apps/backend/src/workspace/knowledge";

test("workspace index admits registered collections without reading or exposing their storage handles", async () => {
  let opened = 0;
  const episodes = {
    id: "episodes",
    name: "Episodes",
    storage: "Notebook",
    audience: "Editors",
    actions: "Read",
    root: "/private",
    async read(): Promise<never> {
      opened++;
      throw Error();
    },
  };
  const hidden = { ...episodes, id: "private", available: () => false };
  assert.equal(workspaceResources(), undefined);
  const index = workspaceResources([
    episodes,
    hidden,
    { ...episodes, id: "guests" },
  ]);
  assert.deepEqual(
    index?.map((r) => r.id),
    ["episodes", "guests"],
  );
  assert.ok(index?.every((r) => !("read" in r || "root" in r)));
  assert.throws(() =>
    workspaceResources([hidden, { ...episodes, id: "private" }]),
  );
  assert.throws(() => workspaceResources([{ ...episodes, id: "../guests" }]));
  const source = {
    id: "scripts",
    label: "Scripts",
    access: () => "read" as const,
    async open(): Promise<never> {
      opened++;
      throw Error();
    },
  };
  const views = await collections(
    [source, { ...source, id: "denied", access: () => null }],
    { kind: "dashboard", mode: "local" },
    true,
  );
  assert.deepEqual(
    views.map((v) => v.id),
    ["scripts"],
  );
  assert.equal(opened, 0);
});

test("an editor and monitor share an episode while a file-only agent and a revoked session cannot read it", async (t) => {
  const { installations } = await import("../../apps/backend/src/installation");
  const { workspaceRequest } =
    await import("../../apps/backend/src/workspace/api");
  const { sharedResults } =
    await import("../../apps/backend/src/conversations");
  const before = process.env.MELON_WORKBENCH;
  const length = installations.length;
  t.after(() => {
    installations.splice(length);
    if (before === undefined) delete process.env.MELON_WORKBENCH;
    else process.env.MELON_WORKBENCH = before;
  });
  process.env.MELON_WORKBENCH = "local";
  let granted = true;
  let reads = 0;
  const episodes = {
    id: "episodes",
    name: "Episodes",
    storage: "Podcast notebook",
    audience: "Editor and monitor",
    actions: "Read",
    available: () => granted,
    async read() {
      reads++;
      return {
        id: "episodes",
        name: "Episodes",
        columns: [{ id: "guest", label: "Guest", type: "text" as const }],
        rows: [["Alex"]],
      };
    },
  };
  const origin = "http://127.0.0.1";
  const request = new Request(origin + "/?index=1&resource=episodes", {
    headers: { origin, "x-melon-workbench": "dashboard" },
  });
  const base = installations[0]!.agent;
  for (const id of ["editor", "monitor", "writer"]) {
    installations.push({
      agent: { ...base, definition: { ...base.definition, id } },
      sharedWorkspace: { id: "team", label: "Team documents", audience: id },
      resources: id === "writer" ? undefined : [episodes],
    });
    const result = await (await workspaceRequest(request, id)).json();
    assert.equal(result.sharedView, "team");
    assert.equal(result.results, id !== "writer");
  }
  const monitor = installations[length + 1]!;
  monitor.sharedWorkspace = undefined;
  monitor.agent.definition.workspace = false;
  const dataOnly = await (await workspaceRequest(request, "monitor")).json();
  assert.deepEqual(dataOnly.views, []);
  assert.equal(dataOnly.resources[0].id, "episodes");
  assert.equal(reads, 0);
  for (const id of ["editor", "monitor"]) {
    const response = await sharedResults(request, id);
    assert.deepEqual((await response?.json())[0].rows, [["Alex"]]);
  }
  assert.equal(await sharedResults(request, "writer"), undefined);
  granted = false;
  assert.equal(await sharedResults(request, "monitor"), undefined);
  assert.deepEqual(
    (await (await workspaceRequest(request, "editor")).json()).resources,
    [],
  );
  process.env.MELON_WORKBENCH = "private";
  granted = true;
  assert.equal(await sharedResults(request, "editor"), undefined);
  assert.equal(reads, 2);
});
