import { workspaceFileHref, workspaceReferences } from "../lib/teams";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Definition, WorkspaceResource } from "@melon/agent-contract";
import { attachedTables, collectionGroups, collectionLink, revealFolder, selectedResource, tableGroups } from "../lib/collections";
import { resultPage, resultTable } from "@melon/agent-contract";
import { workspaceSelection } from "../components/workspace/workspace-selection";
import { resultsCsv } from "../lib/results-csv";

const view = { id: "clips", name: "Clips", audience: "Editors", actions: "Read", storage: "Team notebook" };
function agent(id: string, ...resources: WorkspaceResource[]) {
  return { id, resources } as Definition;
}

test("equal local IDs stay isolated, shared views deduplicate, exact deep links survive reordering", () => {
  const grant = { ...view, collection: { id: "media", name: "Media", shared: true } };
  const agents = [agent("a", view), agent("b", view), agent("d", grant), agent("c", { ...grant, id: "notes" }, grant)];
  const groups = collectionGroups(agents);
  assert.deepEqual(groups.map(g => g.id), ["a:clips", "b:clips", "media"]);
  assert.deepEqual(groups[2].views.map(v => v.resource.id), ["clips", "notes"]);
  assert.equal(groups[2].views[0].agent, "c");
  assert.equal(collectionLink(agents, "d", "notes"), undefined);
  const id = "2026 / 1?keep#a&x";
  const href = collectionLink(agents, "d", "clips", id)!;
  const url = new URL(href, "https://example.test");
  assert.equal(url.pathname, "/collections/media");
  assert.equal(url.searchParams.get("record"), id);
  assert.equal(url.searchParams.get("view"), "clips");
  assert.equal(collectionLink(agents.reverse(), "d", "clips", id), href);
  assert.equal(collectionLink(agents.filter(a => a.id !== "d"), "d", "clips", id), undefined);
});

test("filtered CSV covers the full set and typed sorting keeps row context attached", () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({ minutes: String(i), name: "episode " + i, internal: "secret" }));
  const table = resultTable("clips", "Clips", [
    { id: "minutes", type: "number", label: "Minutes" },
    { id: "name", type: "text", label: "Name" },
  ], rows);
  table.items = rows.map(r => ({ id: r.name, title: r.name, contributors: [] }));
  const query = { search: "episode 1", sort: { column: "minutes", direction: "desc" as const } };
  const first = resultPage(table, { ...query, page: 0 });
  assert.equal(first.rows.length, 20);
  assert.equal(first.page?.total, 111);
  assert.equal(first.rows[0][0], 199);
  assert.equal(first.items![0].id, "episode 199");
  const all = resultPage(table, query);
  const csv = resultsCsv(all, all.rows);
  assert.equal(csv.trimEnd().split("\n").length, 112);
  assert.doesNotMatch(csv, /secret|episode 20/);
  assert.equal(resultPage(table, { record: "episode 200" }).rows[0][0], 200);
  assert.deepEqual(resultPage(table, { record: "missing" }).rows, []);
});

test("team links resolve an authorised shared source without falling back from stale or cross-tab pins", () => {
  const shared = { ...view, collection: { id: "media", name: "Media", shared: true } };
  const folder = { ...view, folder: "clips" };
  const members = [agent("b", view), agent("c", shared), agent("a", shared), agent("d", folder)];
  assert.equal(selectedResource(members, false, null, null)?.agent, "b");
  assert.equal(selectedResource(members, true, null, null)?.agent, "d");
  assert.equal(selectedResource(members, false, "c", view.id)?.agent, "a");
  assert.equal(selectedResource(members, false, "b", view.id)?.agent, "b");
  assert.equal(selectedResource(members, false, "d", view.id), undefined);
  assert.equal(selectedResource(members, true, "b", view.id), undefined);
  assert.equal(selectedResource(members, false, "c", null), undefined);
  assert.equal(selectedResource(members.filter(member => member.id !== "c"), false, "c", view.id), undefined);
});

test("opening a nested workspace file keeps siblings and identically named folders on another reader expanded", () => {
  const a = "/workspace?tab=files&agent=one&view=notes";
  const b = "/workspace?tab=files&agent=two&view=notes";
  const first = revealFolder(new Set(), a, "guides/history.md");
  const second = revealFolder(first, b, "guides/2026/facts.md");
  const third = revealFolder(second, b, "reviews/draft.md");
  assert.deepEqual([...third], [a, a + "#guides/", b, b + "#guides/", b + "#guides/2026/", b + "#reviews/"]);
  assert.equal(revealFolder(third, a, "guides/other.md"), third);
  assert.deepEqual([...first], [a, a + "#guides/"]);
});

test("workspace landings and tree memory belong to a single team or independent agent", () => {
  const folder = { ...view, id: "notes", folder: "notes" };
  const solo = agent("solo", view, folder);
  const other = agent("other", view);
  const read = (member: Definition, query: string, team = "") =>
    workspaceSelection({ team, members: [member], tab: "files" }, new URLSearchParams(query));
  const first = read(solo, "agent=solo");
  assert.equal(first.active?.resource, folder);
  const second = read(other, "agent=other");
  assert.equal(second.active?.resource, view);
  assert.notEqual(first.key, second.key);
  assert.equal(first.key, read(solo, "agent=solo&view=notes&file=a.md").key);
  assert.equal(read(solo, "agent=other").active, undefined);
  assert.equal(read(solo, "agent=solo&record=missing").active, undefined);
  assert.equal(read(solo, "agent=solo&file=TEAM.md").generated, false);
  const member = { ...solo, groups: ["solo", "shared"] };
  const roster = read(member, "file=TEAM.md", "solo");
  assert.equal(roster.generated, true);
  assert.equal(roster.active, undefined);
  assert.notEqual(roster.key, first.key);
  assert.notEqual(roster.key, read(member, "file=TEAM.md", "shared").key);
});

test("an exact record and draft survive a scoped workspace deep link", () => {
  const members = [agent("one", view)];
  const id = "2026 / 1?keep#a&x";
  const query = new URLSearchParams({ agent: "one", view: view.id, record: id, draft: id });
  const scope = { team: "", members, tab: "tables" as const };
  const page = workspaceSelection(scope, query);
  assert.equal(page.active?.resource, view);
  assert.equal(page.record, id);
  assert.equal(page.draft, id);
  query.delete("view");
  assert.equal(workspaceSelection(scope, query).active, undefined);
});

test("shared single files have one direct destination and preserve the default folder", () => {
  const single = { ...view, folder: "status", singleFile: "status.json",
    collection: { id: "shared", name: "Shared", shared: true } };
  const notes = { ...view, id: "notes", folder: "notes" };
  const members = [agent("a", single, notes), agent("b", single)];
  const read = (query: string) => workspaceSelection({ team: "test", members, tab: "files" }, new URLSearchParams(query));
  const home = read("");
  assert.equal(home.folders.length, 2);
  assert.equal(home.active?.resource, notes);
  assert.equal(read("agent=a&view=clips").file, "status.json");
  assert.equal(read("agent=missing&view=clips").active, undefined);
});

test("shared findings resolve the contributor's document and reveal its full path", () => {
  const docs = { ...view, id: "folder-working_documents", folder: "working_documents" };
  const members = [agent("sales", docs), agent("research", docs)];
  const file = "research/2027/01/advertisers/plan.md";
  for (const prefix of ["documents/", "/workspace/documents/"]) {
    const href = workspaceFileHref("Engineering", members, "research", prefix + file)!;
    const url = new URL(href, "https://example.test");
    const selection = workspaceSelection({ team: "Engineering", members, tab: "files" }, url.searchParams);
    assert.equal(selection.active?.agent, "research");
    assert.equal(selection.file, file);
    assert.ok(revealFolder(new Set(), href, file).has(href + "#research/2027/01/advertisers/"));
  }
  assert.equal(workspaceFileHref("", members, undefined, "documents/" + file), undefined);
  assert.equal(workspaceFileHref("", members, "research", "documents/../draft.md"), undefined);
  assert.equal(workspaceFileHref("", members, "research", "knowledge/other/draft.md"), undefined);
});

test("one table entry retains separate report links and only groups registered views", () => {
  const collection = { id: "reports", name: "Sales reports", shared: true };
  const campaign = { ...view, id: "pipeline", label: "Campaign performance", collection };
  const funnel = { ...view, id: "funnel", label: "Application funnel", collection };
  const members = [agent("lead", campaign, funnel, view), agent("peer", campaign)];
  const groups = tableGroups(members);
  assert.deepEqual(groups.map(g => g.name), ["Sales reports", "Clips"]);
  assert.deepEqual(groups[0].views.map(v => v.resource.id), ["pipeline", "funnel"]);
  assert.equal(selectedResource(members, false, "lead", "funnel")?.resource, funnel);
  assert.equal(selectedResource(members, false, "peer", "funnel"), undefined);
  assert.equal(tableGroups([agent("solo", campaign)])[0].name, campaign.label);
});

test("chat references retain their owner, surrounding punctuation and source grants", () => {
  const members = [agent("research", { ...view, id: "folder-working_documents", folder: "working_documents" },
    { ...view, id: "folder-research", folder: "research" })];
  const resolve = (path: string) => workspaceFileHref("Engineering", members, "research", path);
  const a = "documents/research/2027/01/advertisers/plan.md";
  const b = "/workspace/knowledge/research/Überblick.md";
  const rest = ". See https://example.org/documents/a.md and knowledge/other/file.md";
  assert.deepEqual(workspaceReferences("See "+a+", then "+b+rest, resolve),
    ["See ", {label:a,href:resolve(a)}, ", then ", {label:b,href:resolve(b)}, rest]);
  assert.equal(new URL(resolve(b)!, "https://example.test").searchParams.get("file"),"Überblick.md");
  assert.equal(new URL(resolve("documents/one%20two.md")!, "https://example.test").searchParams.get("file"),"one two.md");
  for (const bad of ["%2e%2e/test", "nested%2ffile", "not%5csafe", "%00", "%xy"])
    assert.equal(resolve("documents/" + bad),undefined);
});

test("shared activity appears once and unrelated activity keeps its own link", () => {
  const source = {...view,folder:"coordination",collection:{id:"team",name:"Team",shared:true}};
  function member(id:string,databaseScope:string) {
    return {...agent(id,source),name:id,databaseScope,
      attachedDatabases:[{id:"activity",folder:"coordination",label:"Activity"}]};
  }
  const a=member("a","team"), b=member("b","team"), c=member("c","other");
  assert.deepEqual(attachedTables([b,a]).map(item=>item.member.id),["a"]);
  assert.deepEqual(attachedTables([a,b,c],b).map(item=>[item.member.id,item.label]),
    [["b","Activity · b"],["c","Activity · c"]]);
});

test("team workspace references follow the current reader and preserve old links", () => {
  const members = [agent("lead", { ...view, id: "folder-team", folder: "team" })];
  const resolve = (path: string) => workspaceFileHref("Books", members, "lead", path);
  const path = "/workspace/Reviews/Report.md";
  const href = resolve(path)!;
  assert.match(href, /view=folder-team&file=Reviews%2FReport.md/);
  assert.deepEqual(workspaceReferences(path + ".",resolve), ["",{href,label:path},"."]);
  assert.match(resolve("/workspace/knowledge/research/Report.md")!, /view=folder-research/);
  assert.equal(resolve("/workspace/../private.md"), undefined);
});
