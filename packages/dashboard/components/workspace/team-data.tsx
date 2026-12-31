"use client";

import type { Definition, WorkspaceResource } from "@melon/agent-contract";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Database, ChevronRight, Download, FileText, Folder, FolderOpen, FolderTree, PanelLeftClose, RefreshCw, Table2, Users, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import { fileRecipients } from "../../lib/directory";
import { alphabetical } from "../../lib/alphabetical";
import { DatabaseView, databaseLink } from "./database";
import { endpoint } from "../../lib/database";
import { api } from "../../lib/api";
import { attachedTables, revealFolder, tableGroups } from "../../lib/collections";
import { teamLink, teamMarkdown, workspaceFileHref } from "../../lib/teams";
import { explorerLayout, workspaceSelection, type WorkspaceScope } from "./workspace-selection";
import { ChatResults } from "../chat/chat-results";
import { Markdown } from "../markdown";
import { IconAction } from "../ui/icon-action";
import { Pin } from "../navigation/team-controls";
import { useFileMove } from "./file-move";
import { TeamFolder } from "./documents";
import s from "./team-data.module.css";

type Team = { team: string; members: Definition[] };

// Keep native links and disclosure buttons tabbable. Arrows move focus only.
function navigateExplorer(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.closest("[popover], dialog") ||
      !target.matches("button[aria-expanded], a:has(span)")) return;
  const { key, currentTarget } = event;
  if (!["ArrowDown","ArrowUp","ArrowLeft","ArrowRight","Home","End"].includes(key)) return;
  const items = Array.from(currentTarget.querySelectorAll<HTMLElement>("button[aria-expanded], a:has(span)"))
    .filter(item => item.getClientRects().length && !item.closest("[popover], dialog"));
  const index = items.indexOf(target);
  if (index < 0) return;
  event.preventDefault();
  const expanded = target.getAttribute("aria-expanded");
  if (key === "ArrowRight") {
    if (expanded === "false") target.click();
    else if (expanded === "true" && target.parentElement?.contains(items[index+1] ?? null)) items[index+1]?.focus();
  } else if (key === "ArrowLeft") {
    if (expanded === "true") target.click();
    else items.slice(0,index).reverse().find(item =>
      item.matches("button[aria-expanded=true]") && item.parentElement?.contains(target))?.focus();
  } else {
    const next = key === "Home" ? 0 : key === "End" ? items.length-1 : index+(key === "ArrowUp" ? -1 : 1);
    items[next]?.focus();
  }
}

function Roster({ team, members, href }: Team & { href: string }) {
  // The full roster is generated only when explicitly opened.
  const profiles = useQueries({ queries: members.map(member => ({
    queryKey: ["definition", member.id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Definition[]>("catalog?agent=" + encodeURIComponent(member.id), { signal }),
  })) });
  if (profiles.some(p => p.isError)) return <p role="alert">Team details are unavailable. Reopen to retry.</p>;
  if (profiles.some(p => p.isPending)) return <p role="status">Reading team details…</p>;
  const authorized = profiles.flatMap((p, i) => p.data?.filter(d => d.id === members[i].id) ?? []);
  const text = teamMarkdown(team, authorized);
  return <>
    <header className={s.title}>
      <FileText size={17} aria-hidden />
      <div className={s.fileName}>
        <h2>TEAM.md</h2>
        <span>Generated · Read only</span>
      </div>
      <Pin href={href} label="TEAM.md" kind="file" />
      <IconAction label="Download TEAM.md">
        <a download="TEAM.md" href={"data:text/markdown;charset=utf-8," + encodeURIComponent(text)}>
          <Download size={16} aria-hidden />
        </a>
      </IconAction>
    </header>
    <div className={s.roster}><Markdown text={text} /></div>
  </>;
}

const label = (r: WorkspaceResource) => r.label ?? r.name;

export function TeamData({ team, members, tab }: WorkspaceScope) {
  const params = useSearchParams();
  const client=useQueryClient();
  const [refreshing,setRefreshing]=useState(false);
  async function refresh() {
    setRefreshing(true);
    const agents=new Set(members.map(member=>member.id));
    try {
      await client.invalidateQueries({predicate:({queryKey:[kind,owner,agent,,part]})=>{
        if (kind==="workspace-db-list") return owner===team && agents.has(String(agent));
        // A changed schema revision automatically requests fresh rows and counts.
        if (kind==="workspace-db") return agents.has(String(agent)) && (part==="schema" || part==="history");
        return ["folder","folder-files","workspace-file","results","definition"].includes(String(kind)) &&
          agents.has(String(owner));
      }},{cancelRefetch:false});
    } finally {setRefreshing(false);}
  }
  const refreshButton=<button type="button" aria-label="Refresh workspace" title="Refresh workspace"
    aria-busy={refreshing} disabled={refreshing} onClick={()=>void refresh()}>
    <RefreshCw size={15} aria-hidden />
  </button>;
  const owners = members.filter((member, i) => member.databaseScope &&
    members.findIndex(other => other.databaseScope === member.databaseScope) === i);
  const stores = useQueries({ queries: owners.map(member => ({
    queryKey: ["workspace-db-list", team, member.id, member.databaseScope],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<{ databases: string[]; deleted?: string[] }>(endpoint(member.id), { signal }),
    staleTime: 15000, refetchInterval: 30000, retry: false,
  })) });
  const owner = members.find(member => member.id === params?.get("agent"));
  const database = params?.get("view") === "database" && owner?.databaseScope ? params.get("database") : null;
  const attachments = attachedTables(members,owner);
  const attached = attachments.find(a => a.member === owner && a.name === database);
  const { key, resources, folders, sheets, file, record, draft, creating, generated, landing, active } =
    workspaceSelection({ team, members, tab }, params);
  const router = useRouter();
  const oldView = params?.get("view");
  const retired = tab === "files" && !active && !creating && owner && oldView?.startsWith("folder-") &&
    owner.resources?.some(r => r.folder === "team");
  const legacy = useQuery({
    queryKey: ["workspace-redirect", owner?.id, oldView, file],
    enabled: !!retired, retry: false,
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ view: "knowledge/" + oldView!.slice(7), preview: "1", file: file ?? "" });
      return api<{ moved?: { view: string; file?: string; directory?: string } }>("workspaces/" + encodeURIComponent(owner!.id) + "?" + query, { signal });
    },
  });
  const moved = legacy.data?.moved;
  useEffect(() => {
    if (retired && owner && moved) router.replace(teamLink(team, "files", { agent: owner.id, ...moved }));
  }, [retired, owner, moved, team, router]);
  const rosterLink = teamLink(team, "files", { file: "TEAM.md" });
  const link = (entry: typeof resources[number], file?: string, create?: boolean) =>
    teamLink(team, entry.resource.folder ? "files" : "tables",
      { agent: entry.agent, view: entry.resource.id, file, new: create ? "1" : undefined });
  const [narrow, resize] = useState(() => typeof window !== "undefined" && matchMedia("(max-width: 930px)").matches);
  const showingIndex = narrow && landing;
  const current = !showingIndex && active ? link(active) : undefined;
  const tables = tableGroups(members).sort((a,b) => alphabetical(a.name,b.name));
  const selectedTable = tables.find(group => group.views.some(view => link(view) === current));
  const { roots, children } = explorerLayout(members, folders);
  const home = roots.find(e => e.resource.folder === "team");
  const agents = roots.filter(e => e.resource.folder === "instructions");
  const contains = (entry: typeof folders[number], item: typeof attachments[number]) =>
    entry.resource.folder === item.folder && (entry.agent === item.member.id ||
      (entry.resource.collection?.shared && item.member.resources?.some(r =>
        r.folder === item.folder && r.collection?.shared && r.collection.id === entry.resource.collection?.id)));
  const databases = stores.flatMap((store,i) => store.isError ? [] :
    (store.data?.databases ?? []).map(name => {
      const member = owners[i];
      const [folder, ...parts] = name.split("/");
      const parent = parts.length ? roots.find(e => !e.resource.singleFile && e.resource.folder === folder &&
        members.some(m => m.id === e.agent && m.databaseScope === member.databaseScope)) : undefined;
      return { name, member, parent, path: parts.join("/") + ".sqlite" };
    }));
  const deleted = stores.flatMap((store,i) => store.isError ? [] :
    (store.data?.deleted ?? []).map(name => ({ name, member: owners[i] })));
  const managed = databases.find(d => d.name === database && d.member.databaseScope === owner?.databaseScope);
  const selected = managed?.parent ?? roots.find(e => (attached && contains(e, attached)) || link(e) === current || children.get(e)?.some(c => link(c.entry) === current));
  const parent = selected && !selected.resource.singleFile ? link(selected) : undefined;
  const nested = selected && children.get(selected)?.find(c => link(c.entry) === current);
  const directory = !creating && params?.get("directory");
  const reveal = managed?.parent ? managed.path : nested ? nested.path + (nested.entry.resource.singleFile ? "" : file ?? "") : file ?? (directory ? directory + "/" : undefined);
  const grouped = !!selected && agents.includes(selected);

  // Persist navigation only. Selections reveal their ancestors without closing other branches.
  const [expanded, expand] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem(key) ?? "[]")); }
    catch { return new Set(); }
  });
  useEffect(() => {
    if (parent) expand(previous => {
      const next = revealFolder(previous, parent, reveal);
      return grouped ? revealFolder(next, home ? link(home) + "#Agents/" : "agents") : next;
    });
  }, [parent, reveal, grouped]);
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify([...expanded])); }
    catch { /* Continue without restoring the tree on a later visit. */ }
  }, [key, expanded]);
  function toggle(path: string) {
    expand(previous => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  const [width, setWidth] = useState(() => {
    try { return Math.min(540, Math.max(212, Number(localStorage.getItem("explorerWidth")) || 272)); }
    catch { return 272; }
  });
  function adjust(value: number) {
    const next = Math.min(540, Math.max(212, Math.round(value)));
    setWidth(next);
    try { localStorage.setItem("explorerWidth", String(next)); } catch { /* Optional preference. */ }
  }
  const [collapsed, collapse] = useState(false);
  const [drawer, show] = useState(false);
  useEffect(() => {
    const media = matchMedia("(max-width: 930px)");
    const update = () => { resize(media.matches); show(false); };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  function importDestination(entry: typeof resources[number]) {
    const scope = members.find(member => member.id === entry.agent)?.databaseScope;
    const store = stores[owners.findIndex(member => member.databaseScope === scope)];
    if (!scope || !entry.resource.folder || !store?.data || store.isError) return;
    return { team, agent:entry.agent, folder:entry.resource.folder,
      databases:store.data.databases, deleted:store.data.deleted ?? [] };
  }
  const move = useFileMove();
  const folderProps = (entry: typeof resources[number]) => ({
    move,
    canImport: !!importDestination(entry),
    databaseHref: (name:string)=>databaseLink(team,entry.agent,name),
    workspaceHref: (value: string) => workspaceFileHref(team, members, entry.agent, value),
    movedHref: (target: { view: string; file: string }) => teamLink(team, "files", { agent: entry.agent, ...target }),
    selected: current === link(entry),
    asset: params?.get("asset") ?? undefined,
    directory: creating ? params?.get("directory") ?? undefined : undefined,
    file,
    creating: creating && file === undefined,
    href: (path?: string, create?: boolean) => link(entry, path, create),
  });
  function resourceName(entry: typeof resources[number]) {
    const title = label(entry.resource);
    const duplicate = resources.some(v => v !== entry && label(v.resource) === title);
    return <span>{title}{duplicate && <small> · {members.find(m => m.id === entry.agent)?.name}</small>}</span>;
  }
  function folderButton(id: string, title: ReactNode, contents: ReactNode) {
    const open = expanded.has(id);
    const Icon = open ? FolderOpen : Folder;
    return <div className={s.branch} key={id}>
      <button type="button" className={s.folder} {...move.destination(id)} aria-expanded={open} onClick={() => toggle(id)}>
        <ChevronRight size={13} aria-hidden /><Icon size={15} aria-hidden />{title}
      </button>
      {open && contents}
    </div>;
  }
  function fileLink(entry: typeof folders[number], title: ReactNode) {
    const id = link(entry);
    return <Link key={id} prefetch={false} href={link(entry, entry.resource.singleFile)}
      aria-current={current === id ? "page" : undefined}>
      <FileText size={15} aria-hidden />{title}
    </Link>;
  }
  function folderView(entry: typeof folders[number], prefix = link(entry) + "#"): ReactNode {
    const mounts = (children.get(entry) ?? []).map(({ entry: child, path }) => ({
      path, node: child.resource.singleFile ? fileLink(child, <span>{child.resource.workspacePath && !child.resource.explorer ? path : child.resource.singleFile}</span>)
        : folderView(child, prefix + path),
    }));
    if (home && entry === home) for (const child of roots) {
      const path = child.resource.workspacePath;
      if (!path || agents.includes(child)) continue;
      mounts.push({ path, node: child.resource.singleFile ? fileLink(child, <span>{path}</span>)
        : folderButton(link(child), resourceName(child), folderView(child)) });
    }
    if (entry === home && agents.length) mounts.push({ path: "Agents/", node: agentFolders() });
    const attachedFiles = home ? [] : attachments.filter(a => contains(entry, a)).map(a => ({
      path: a.id + ".sqlite", node: <Link key={a.name} prefetch={false}
        href={databaseLink(team,a.member.id,a.name)} aria-current={a === attached ? "page" : undefined}>
        <Database size={15} aria-hidden /><span>{a.id}.sqlite</span>
      </Link>,
    }));
    const localFiles = databases.filter(d => d.parent === entry).map(d => ({
      path: d.path, node: <Link key={d.name} prefetch={false} title={d.path}
        href={databaseLink(team,d.member.id,d.name)} aria-current={d === managed ? "page" : undefined}>
        <Database size={15} aria-hidden /><span>{d.path.split("/").at(-1)}</span>
      </Link>,
    }));
    const labels = entry.resource.folder === "instructions" ?
      new Map(members.find(m => m.id === entry.agent)?.roles?.map(r => ["subagents/" + r.id + "/", r.name])) : undefined;
    return <TeamFolder key={link(entry)} agent={entry.agent} folder={entry.resource.folder!} team={folderProps(entry)}
      mounts={[...(mounts ?? []), ...attachedFiles, ...localFiles]} labels={labels}
      branch={{ isOpen: path => expanded.has(prefix + path), toggle: path => toggle(prefix + path) }} />;
  }
  const agentName = (entry: typeof folders[number]) => members.find(m => m.id === entry.agent)?.name ?? entry.agent;
  function agentFolders() {
    return <div key="agents" className={s.agents}>{agents.toSorted((a,b) => alphabetical(agentName(a), agentName(b))).map(entry =>
      folderButton(link(entry), <span>{agentName(entry)}</span>, folderView(entry)))}</div>;
  }
  const entries = [
    ...(team && !roots.some(e => e.resource.folder === "team") ? [{ name: "TEAM.md", folder: false, node:
      <Link key={rosterLink} prefetch={false} href={rosterLink} aria-current={generated ? "page" : undefined}>
        <FileText size={15} aria-hidden /> <span>TEAM.md</span>
      </Link> }] : []),
    ...(!home && agents.length ? [{ name: "Agents", folder: true, node: folderButton("agents", <span>Agents</span>, agentFolders()) }] : []),
    ...roots.filter(e => !agents.includes(e) && e !== home && !(home && e.resource.workspacePath)).map(entry => ({
      name: label(entry.resource), folder: !entry.resource.singleFile,
      node: entry.resource.singleFile ? fileLink(entry, resourceName(entry))
        : folderButton(link(entry), resourceName(entry), folderView(entry)),
    })),
  ].sort((a, b) => Number(a.folder) - Number(b.folder) || alphabetical(a.name, b.name));
  const tree = <nav aria-label="Workspace explorer" className={s.tree} onKeyDown={navigateExplorer} onClick={event => {
    if ((event.target as Element).closest("a")) show(false);
  }}>
    <div className={s.branch}>
      <h3>Files</h3>
      {home && folderView(home)}
    </div>
    {entries.map(item => item.node)}
    {databases.filter(d => !d.parent).map(({ name, member }) => <Link key={"file-" + member.id + name} prefetch={false}
      href={databaseLink(team, member.id, name)}>
      <Database size={15} aria-hidden /><span>{name}.sqlite</span>
    </Link>)}
    {!folders.length && !databases.length && <p>No folders</p>}
    <h3>Tables</h3>
    {attachments.map(a => <Link key={a.member.id + a.name} prefetch={false}
      href={databaseLink(team, a.member.id, a.name)} aria-current={a === attached ? "page" : undefined}>
      <Database size={15} aria-hidden /><span>{a.label}</span>
    </Link>)}
    {tables.map(group => {
      const entry = group.views.find(view => link(view) === current) ?? group.views[0];
      return <Link key={group.id} prefetch={false} href={link(entry)}
        aria-current={selectedTable === group ? "page" : undefined}>
        <Table2 size={15} aria-hidden /><span>{group.name}</span>
      </Link>;
    })}
    {databases.map(({ name, member }) => <Link title={name} key={"table-" + member.id + name} prefetch={false}
      aria-current={database === name && owner?.databaseScope === member.databaseScope ? "page" : undefined}
      href={databaseLink(team, member.id, name)}>
      <Database size={15} aria-hidden /><span>{name.split("/").at(-1)}{databases.some(d => d.name !== name && d.name.split("/").at(-1) === name.split("/").at(-1)) && <small> · {name.split("/").slice(0,-1).join("/")}</small>}{owners.length > 1 && <small> · {member.name}</small>}</span>
    </Link>)}
    {deleted.length > 0 && folderButton("deleted-databases", <span>Deleted databases</span>,
      deleted.map(({ name, member }) => <Link key={member.id + "/" + name} title={name} prefetch={false}
        aria-current={database === name && owner?.databaseScope === member.databaseScope ? "page" : undefined}
        href={databaseLink(team,member.id,name)}>
        <Database size={15} aria-hidden /><span>{name}{owners.length > 1 && <small> · {member.name}</small>}</span>
      </Link>))}
    {stores.map((store, i) => store.isError && <button key={owners[i].id}
      onClick={() => void store.refetch()}>Retry database list</button>)}
    {!sheets.length && !attachments.length && !databases.length && !deleted.length && !stores.some(s => s.isPending || s.isError) && <p>No tables</p>}
  </nav>;

  if (showingIndex) return <section className={s.mobileTree}>
    <div className={s.top}><h2>Workspace</h2>{refreshButton}</div>
    {tree}
  </section>;

  function content() {
    if (database && owner?.databaseScope && (!database.startsWith("@") || attached)) return <DatabaseView label={attached?.label} tables={attached?.tables}
      initialSearch={params?.get("q")?.slice(0,180)} rowKey={params?.get("row") ?? undefined}
      match={params?.get("field") && params.has("value") ? {field:params.get("field")!, value:params.get("value")!} : undefined} team={team} agent={owner.id}
      deleted={deleted.some(item => item.name === database && item.member.databaseScope === owner.databaseScope)}
      key={owner.databaseScope + "/" + database} scope={owner.databaseScope} name={database}
      table={params?.get("table") ?? undefined} />;
    if (generated) return <Roster team={team} href={rosterLink} members={members} />;
    if (retired && (legacy.isPending || moved)) return <p role="status">Opening the current location…</p>;
    if (!active) return <p role="status">{!landing ?
      "Resource unavailable. Choose another item." : tab === "tables" ?
      "No tables in this workspace." : team && !roots.some(e => e.resource.folder === "team") ? "Open TEAM.md in the explorer to see who works here." : "No files or tables in this workspace."}</p>;
    const { resource } = active;
    const Icon = resource.folder ? Folder : Table2;
    const href = link(active);
    return <>
      {!resource.singleFile && (!resource.folder || !file) && <header>
        <div className={s.title}>
          <Icon size={17} aria-hidden />
          <h2>{selectedTable?.name ?? label(resource)}</h2>
          {!resource.folder && <Pin href={href} label={label(resource)} kind="table" />}
        </div>
        <div className={s.access}>
          <Users size={14} aria-hidden />
          <span>{resource.audience} · {resource.actions}</span>
        </div>
        {selectedTable && selectedTable.views.length > 1 && <nav className={s.views} aria-label={selectedTable.name + " views"}>
          {selectedTable.views.map(view => <Link key={link(view)} href={link(view)} prefetch={false}
            aria-current={link(view) === current ? "page" : undefined}>{label(view.resource)}</Link>)}
        </nav>}
      </header>}
      {resource.folder ?
        <div className={s.files} data-workspace="">
          <TeamFolder agent={active.agent} folder={resource.folder} team={{...folderProps(active), destination:importDestination(active),
            chat: { team, workspacePath:resource.workspacePath, singleFile:resource.singleFile, recipients:fileRecipients(members,active.agent,resource) }}} />
        </div> :
        <ChatResults key={href} agent={active.agent} resource={resource} href={href} team={{ name: team, members }}
          target={record} draft={draft} />}
    </>;
  }
  return <div className={s.workspace}>
    {!narrow && !collapsed && <aside className={s.explorer} style={{width}}>
      <div className={s.top}>
        <h2>Workspace</h2>
        {refreshButton}
        <button type="button" aria-label="Hide explorer" title="Hide explorer" onClick={() => collapse(true)}>
          <PanelLeftClose size={16} aria-hidden />
        </button>
      </div>
      {tree}
      <div role="separator" aria-label="Explorer width" aria-orientation="vertical" tabIndex={0}
        aria-valuenow={width} aria-valuemin={212} aria-valuemax={540} className={s.resize}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            adjust(event.clientX - event.currentTarget.parentElement!.getBoundingClientRect().left);
        }}
        onDoubleClick={() => adjust(272)}
        onKeyDown={event => {
          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            event.preventDefault();
            adjust(width + (event.key === "ArrowRight" ? 24 : -24));
          } else if (event.key === "Home") adjust(212);
          else if (event.key === "End") adjust(540);
        }}/>
    </aside>}
    <section className={s.page} aria-label={active ? label(active.resource) : "Workspace"}>
      {(narrow || collapsed) && <div className={s.mobileTools}>
      {narrow ? <Dialog.Root open={drawer} onOpenChange={show}>
        <Dialog.Trigger className={s.trigger}><FolderTree size={16} aria-hidden /> Files &amp; tables</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className={s.overlay}/>
          <Dialog.Content className={s.drawer} aria-describedby={undefined}>
            <div className={s.top}>
              <Dialog.Title>Workspace</Dialog.Title>
              {refreshButton}
              <Dialog.Close aria-label="Close explorer"><X size={18} aria-hidden /></Dialog.Close>
            </div>
            {tree}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root> : collapsed && <button className={s.trigger} onClick={() => collapse(false)}>
        <FolderTree size={16} aria-hidden /> Files &amp; tables
      </button>}
      {!drawer && refreshButton}
      </div>}
      {content()}
    </section>
  </div>;
}
