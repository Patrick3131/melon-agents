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
  const firstFolder = folders.find(v => !v.resource.singleFile) ?? folders[0];
  const active = landing ? (tab === "files" ? firstFolder ?? sheets[0] : sheets[0])
    : agent && view && validTarget ? selectedResource(members, tab === "files", agent, view) : undefined;
  return { key, resources, folders, sheets, file: file ?? active?.resource.singleFile, record, draft, creating, generated, landing, active };
}
