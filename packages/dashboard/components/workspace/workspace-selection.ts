import type { Definition } from "@melon/agent-contract";
import { selectedResource } from "../../lib/collections";
import { teamResources } from "../../lib/teams";

export type WorkspaceScope = { team: string; members: Definition[]; tab: "files" | "tables" };

export function workspaceSelection({ team, members, tab }: WorkspaceScope, params: Pick<URLSearchParams, "get"> | null) {
  const agent = params?.get("agent") ?? null;
  const view = params?.get("view") ?? null;
  const file = params?.get("file") ?? undefined;
  const record = params?.get("record") ?? undefined;
  const draft = params?.get("draft") ?? undefined;
  const creating = params?.get("new") === "1";
  const resources = teamResources(members);
  const folders = resources.filter(v => v.resource.folder);
  const sheets = resources.filter(v => !v.resource.folder);
  const key = "workspace-tree:" + (team ? "team:" + team : "agent:" + members[0]?.id);

  // The agent identifies the workspace on a standalone landing, and the reader on a deep link.
  const scopeOnly = team ? agent === null : members.length === 1 && agent === members[0].id;
  const root = scopeOnly && view === null && record === undefined && draft === undefined && !creating;
  const generated = !!team && root && tab === "files" && file === "TEAM.md";
  const landing = root && file === undefined;
  const validTarget = tab === "files" ? record === undefined && draft === undefined : file === undefined && !creating;
  const firstFolder = folders.find(v => v.resource.folder === "team") ?? folders.find(v => v.resource.folder === "guide") ?? folders.find(v => !v.resource.singleFile) ?? folders[0];
  const active = landing ? (tab === "files" ? firstFolder ?? sheets[0] : sheets[0])
    : agent && view && validTarget ? selectedResource(members, tab === "files", agent, view) : undefined;
  return { key, resources, folders, sheets, file: file ?? active?.resource.singleFile, record, draft, creating, generated, landing, active };
}

type Entry = ReturnType<typeof teamResources>[number];

// Only nest under a visible folder published by the same installation, including
// a shared folder whose canonical reader may be a different team member.
export function explorerLayout(members: Definition[], folders: Entry[]) {
  const roots: Entry[] = [];
  const team = folders.some(f => f.resource.folder === "team");
  const children = new Map<Entry, { entry: Entry; path: string }[]>();
  for (const entry of folders) {
    const { explorer, singleFile, name, workspacePath, folder } = entry.resource;
    if (team && (folder === "instructions" || explorer?.parent === "instructions")) continue;
    const owner = members.find(m => m.id === entry.agent);
    const target = workspacePath?.includes("/") ? owner?.resources?.find(r => r.workspacePath === workspacePath.split("/")[0])
      : explorer && owner?.resources?.find(r => r.folder === explorer.parent);
    const parent = target && folders.find(f => f.resource === target ||
      (target.collection?.shared && f.resource.collection?.shared &&
        target.collection.id === f.resource.collection.id && target.id === f.resource.id));
    if (!parent || parent.resource.singleFile || parent.resource.explorer) {
      roots.push(entry);
      continue;
    }
    const path = workspacePath ? workspacePath.split("/").at(-1)! + (singleFile ? "" : "/") : (explorer?.directory ? explorer.directory + "/" : "") + (singleFile ?? name + "/");
    const items = children.get(parent) ?? [];
    items.push({ entry, path });
    children.set(parent, items);
  }
  return { roots, children };
}
