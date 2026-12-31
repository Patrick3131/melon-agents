import type { Definition, WorkspaceResource } from "@melon/agent-contract";
import { api } from "./api";

type Collection = {
  id: string;
  name: string;
  audience: string;
  agents: string[];
  views: { agent: string; resource: WorkspaceResource }[];
};

function collectionId(agent: string, resource: WorkspaceResource) {
  return resource.collection?.shared ? resource.collection.id : agent + ":" + (resource.collection?.id ?? resource.id);
}

// A shared folder alone does not imply shared tables. Match both scopes,
// and keep the requested owner so an existing deep link still works.
export function attachedTables(members: Definition[], selected?: Definition) {
  const items = members.flatMap(member => member.attachedDatabases?.map(item => {
    const folder = member.resources?.find(r => r.folder === item.folder);
    const group = folder?.collection?.shared && member.databaseScope
      ? [member.databaseScope,folder.collection.id] : [member.id];
    return { ...item, member, name:"@" + item.id, key:JSON.stringify([...group,item.folder,item.id]) };
  }) ?? []);
  const unique = new Map<string,typeof items[number]>();
  for (const item of items) {
    const prior = unique.get(item.key);
    if (!prior || item.member === selected || (prior.member !== selected && item.member.id < prior.member.id))
      unique.set(item.key,item);
  }
  const rows = [...unique.values()];
  return rows.map(item => rows.some(other => other !== item && other.label === item.label)
    ? {...item,label:item.label + " · " + item.member.name} : item);
}

/** Match the authorised registration first. Only then resolve an explicitly shared view. */
export function selectedResource(members: Definition[], folders: boolean, agent: string | null, view: string | null) {
  const views = collectionGroups(members).flatMap(g => g.views).filter(v => !!v.resource.folder === folders);
  if (agent === null && view === null) return views[0];
  if (!agent || !view) return;
  const requested = members.find(member => member.id === agent)?.resources?.find(resource => resource.id === view);
  if (!requested || !!requested.folder !== folders) return;
  const id = collectionId(agent, requested);
  return views.find(v => v.resource.id === view && collectionId(v.agent, v.resource) === id);
}

/** An explicit shared collection and equal local view IDs refer to one registration. */
export function collectionGroups(agents: Definition[]) {
  const groups = new Map<string, Collection>();
  for (const agent of agents) {
    for (const resource of agent.resources ?? []) {
      const id = collectionId(agent.id, resource);
      let group = groups.get(id);
      if (!group) {
        group = { id, name: resource.collection?.name ?? resource.name, audience: resource.audience, agents: [], views: [] };
        groups.set(id, group);
      }
      if (!group.agents.includes(agent.id)) group.agents.push(agent.id);
      const view = group.views.find(v => v.resource.id === resource.id);
      if (!view) group.views.push({ agent: agent.id, resource });
      // Reordering the installation must not change the backing reader for an existing view.
      else if (agent.id < view.agent) Object.assign(view, { agent: agent.id, resource });
    }
  }
  return [...groups.values()];
}

// Keep each report's canonical URL, reader and pin while presenting a single
// collection in the workspace sidebar. File mounts have their own hierarchy.
export function tableGroups(members: Definition[]) {
  return collectionGroups(members).flatMap(group => {
    const views = group.views.filter(entry => !entry.resource.folder);
    const first = views[0]?.resource;
    if (!first) return [];
    return [{ id: group.id, views, name: views.length > 1 ? group.name : first.label ?? first.name }];
  });
}

export function collectionLink(agents: Definition[], agent: string, resourceId: string, item?: string) {
  const resource = agents.find(a => a.id === agent)?.resources?.find(r => r.id === resourceId);
  if (!resource) return;
  const query = new URLSearchParams({ view: resource.id });
  if (item !== undefined) query.set("record", item);
  return "/collections/" + encodeURIComponent(collectionId(agent, resource)) + "?" + query;
}

export function folderListing(agent: string, folder: string, q = "", offset = 0, signal?: AbortSignal) {
  const params = new URLSearchParams({ summary: "1", view: "knowledge/" + folder, q, offset: String(offset) });
  return api<{ files: { path: string }[]; count: number; bytes: number }>(
    "workspaces/" + encodeURIComponent(agent) + "?" + params, { signal, redirect: "error" });
}

// Folder mounts can publish the same path. The root URL retains the authorised
// reader, view and scope. Only expand the ancestors, never the file itself.
export function revealFolder(expanded: Set<string>, root: string, file?: string) {
  const next = new Set(expanded);
  next.add(root);
  let ancestor = root + "#";
  for (const part of file?.split("/").slice(0, -1) ?? []) {
    ancestor += part + "/";
    next.add(ancestor);
  }
  return next.size === expanded.size ? expanded : next;
}
