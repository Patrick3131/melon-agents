import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Installation, KnowledgeSource } from "@melon/agent-runtime/host";
import { resultTable, type ResultTable } from "@melon/agent-contract";
import { catalogEntry } from "../../apps/backend/src/eve-catalog";
import { directoryEntry } from "../../apps/backend/src/directory";
import { sharedResults } from "../../apps/backend/src/conversations";
import { workspaceRequest } from "../../apps/backend/src/workspace/api";
import { installations } from "../../apps/backend/src/installation";
import { collectionLink } from "../../packages/dashboard/lib/collections";
import { resultsCsv } from "../../packages/dashboard/lib/results-csv";

const origin = "http://127.0.0.1";
function request(params: Record<string, string>) {
  return new Request(origin + "/?" + new URLSearchParams(params), {
    headers: { origin, "x-melon-workbench": "dashboard" },
  });
}

function install(id: string): Installation {
  return { agent: {
    definition: {
      id, name: "Library", version: "1", description: "Summarize volumes", kind: "workflow",
      workspace: false, inputSchema: {}, outputSchema: {}, example: null,
    },
    validate: value => String(value), prepare: () => [], run: async input => input, finish: results => results,
  } };
}

test("the directory identifies the skill owner without sending instructions or files", () => {
  const entry = directoryEntry({
    ...install("library").agent.definition,
    roles: ["lead", "editor"].map(id => ({
      id, name: id, activation: "As needed", description: "", systemInstructions: "private prompt",
    })),
    skillBundles: [{
      name: "copy-edit", description: "Editorial guide", guides: { editor: "private guide" },
      files: { "example.md": "private example" },
    }],
  });
  assert.deepEqual(entry.roles?.map(role => role.skills), [[], ["copy-edit"]]);
  assert.doesNotMatch(JSON.stringify(entry), /private|example\.md|skillBundles/);
});

test("a private workflow with no chat has isolated lookup, export and revocation", async t => {
  const before = process.env.MELON_WORKBENCH;
  const length = installations.length;
  t.after(() => {
    installations.splice(length);
    if (before === undefined) delete process.env.MELON_WORKBENCH;
    else process.env.MELON_WORKBENCH = before;
  });
  process.env.MELON_WORKBENCH = "local";
  let granted = true;
  const id = "book / 206?&";
  const entries = ["library", "museum"].map(name => {
    const entry = install(name);
    entry.resources = [{
      id: "shelf", name: "Shelf", audience: name, storage: "Shelf inventory", actions: "Read",
      available: () => granted,
      read: async () => {
        const rows = Array.from({ length: 206 }, (_, i) => ({ volume: name + " " + (i + 1) }));
        const table = resultTable("shelf", "Shelf", [{ id: "volume", label: "Volume", type: "text" }], rows);
        table.items = rows.map((r, i) => ({ id: i === 205 ? id : String(i), title: r.volume, contributors: [] }));
        return table;
      },
    }];
    installations.push(entry);
    return entry;
  });
  const directory = () => entries.map(entry => directoryEntry(catalogEntry(entry.agent.definition, entry, true)));
  assert.equal(await entries[0]!.agent.run("chapter"), "chapter");
  const link = collectionLink(directory(), "library", "shelf", id)!;
  assert.ok(link.startsWith("/collections/library%3Ashelf?"));
  const params = new URL(link, origin).searchParams;
  const read = async (filters: Record<string, string>) => {
    const response = await sharedResults(request({ resource: params.get("view")!, ...filters }), "library");
    assert.equal(response?.status, 200);
    return (await response!.json())[0] as ResultTable;
  };
  const page = await read({ page: "0" });
  assert.equal(page.rows.length, 20);
  assert.equal(page.page?.total, 206);
  assert.equal(page.recipients, undefined);
  const target = await read({ record: params.get("record")! });
  assert.deepEqual(target.rows, [["library 206"]]);
  const all = await read({ search: "library" });
  assert.equal(all.rows.length, 206);
  assert.doesNotMatch(resultsCsv(all, all.rows), /museum/);
  granted = false;
  assert.equal(collectionLink(directory(), "library", "shelf", id), undefined);
  assert.equal(await sharedResults(request({ resource: "shelf" }), "library"), undefined);
});

test("folder grants are projected without opening other mounts, including on file reads", async t => {
  const before = process.env.MELON_WORKBENCH;
  const length = installations.length;
  const root = await mkdtemp(join(tmpdir(), "scoped-library-"));
  t.after(async () => {
    installations.splice(length);
    if (before === undefined) delete process.env.MELON_WORKBENCH;
    else process.env.MELON_WORKBENCH = before;
    await rm(root, { force: true, recursive: true });
  });
  process.env.MELON_WORKBENCH = "local";
  const entry = install("reference");
  const opens: string[] = [];
  let granted = true;
  function source(id: string): KnowledgeSource {
    return { id, label: id, access: () => granted && id !== "secret" ? "read" : null,
      open: () => { opens.push(id); return { kind: "local", root }; },
    };
  }
  entry.sharedWorkspace = { id: "notes", label: "Personal notes", audience: "curator",
    knowledge: [source("guides"), source("catalogues"), source("secret")] };
  installations.push(entry);
  await writeFile(join(root, "guide.md"), "Instructions");
  const project = () => catalogEntry(entry.agent.definition, entry, true);
  assert.deepEqual(project().resources?.map(r => r.folder), ["guides", "catalogues", "working_documents"]);
  const views = await workspaceRequest(request({ documents: "1" }), "reference");
  assert.deepEqual((await views.json()).views, [{ id: "notes", label: "Personal notes" }]);
  assert.equal(opens.length, 0);
  const selected = await workspaceRequest(request({ folder: "guides" }), "reference");
  assert.equal((await selected.json()).views[1].writable, false);
  const file = { view: "knowledge/guides", file: "guide.md" };
  assert.equal((await (await workspaceRequest(request(file), "reference")).json()).body, "Instructions");
  assert.deepEqual([...new Set(opens)], ["guides"]);
  granted = false;
  assert.deepEqual(project().resources?.map(r => r.folder), ["working_documents"]);
  assert.equal((await workspaceRequest(request(file), "reference")).status, 403);
});
