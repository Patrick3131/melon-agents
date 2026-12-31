"use client";
import { type ReactNode, useId, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { Destination } from "./table-import";
const TableImport = dynamic(() => import("./table-import"));
import { useRouter } from "next/navigation";
import {
  ChevronRight, Ellipsis, Folder, FolderOpen, FileText,
  ArrowLeft, Download, MessageCircleQuestion,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  CodeXml,
  Pencil,
} from "lucide-react";
import { fileQuestion } from "../../lib/directory";
import { documentLink } from "../../lib/document-link";
import { api } from "../../lib/api";
import { FileTree, type FolderExpansion } from "./file-tree";
import { IconAction } from "../ui/icon-action";
import { Pin } from "../navigation/team-controls";
import { MarkdownReader } from "../markdown-reader";
import { UploadFile } from "./upload-file";
import { FileActions,resourceHref } from "./file-actions";
import { FileHistory, SourceLink, type Source } from "./file-history";
import { Downloads, RestoreFolder } from "./archive";
import { TextPreview } from "../chat/project-files";
import s from "./documents.module.css";

type Viewer = {
  viewer: string;
  writable: boolean;
  sharedView?: string;
  defaultFile?: string;
  label?: string;
  hint?: string;
  maxLength?: number;
  views: {
    id: string; label: string; audience?: string; alias?: boolean; writable?: boolean;
    fixed?: string[];
    archive?: {support?:boolean}; paths?: string[];
    document?: { file: string; maxLength: number };
    syncedAt?: string; revision?: string; stale?: boolean; unavailable?: boolean;
  }[];
};
type Doc = {
  source?: Source;
  author?: string;
  asset?: string;
  preview?: "partial" | "binary";
  bytes?: number;
  path: string;
  body: string;
  revision: string;
  saved: string;
};
type Access = { agent: string; revoke?: () => void };
function denied(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return status === 401 || status === 403;
}

function request<T>(
  { agent, revoke }: Access,
  params: Record<string, string>,
  body?: unknown,
  signal?: AbortSignal,
) {
  return api<T>(
    "workspaces/" +
      encodeURIComponent(agent) +
      "?" +
      new URLSearchParams(params),
    {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  ).catch((err) => {
    if (denied(err)) revoke?.();
    throw err;
  });
}

// Read the registered file directly. Recheck access and contents on every visit.
export function useWorkspaceDocument(agent: string, folder: string, file: string) {
  const view = "knowledge/" + folder;
  return useQuery({
    queryKey: ["workspace-file", agent, view, { file }],
    queryFn: ({ signal }) => request<Doc>({ agent }, { view, file }, undefined, signal),
    gcTime: 0, staleTime: 0, retry: false,
  });
}

type TeamFolderView = {
  move: ReturnType<typeof import("./file-move").useFileMove>;
  chat?: { team:string; workspacePath?:string; singleFile?:string; recipients:{id:string;name:string}[] };
  directory?:string;
  asset?: string;
  destination?: Destination;
  canImport?: boolean;
  databaseHref?: (name:string)=>string;
  workspaceHref: (value: string) => string | undefined;
  movedHref: (target: { view: string; file: string }) => string;
  selected: boolean;
  file?: string;
  creating: boolean;
  href: (path?: string, create?: boolean) => string;
};
function FileQuestion({chat, folder, path, fail}: {
  chat: NonNullable<TeamFolderView["chat"]>; folder:string; path:string; fail:(message:string)=>void;
}) {
  const id = useId();
  const router = useRouter();
  function ask(agent:string) {
    document.getElementById(id)?.hidePopover();
    const connected = chat.workspacePath;
    try { router.push(connected ? fileQuestion(agent, chat.team, "team", chat.singleFile ? connected : connected + "/" + path)
      : fileQuestion(agent, chat.team, folder, path)); }
    catch { fail("Couldn’t open a draft. Allow browser storage and try again."); }
  }
  const single = chat.recipients.length === 1;
  return <>
    <IconAction label="Ask about this file">
      <button type="button" popoverTarget={single ? undefined : id}
        onClick={single ? () => ask(chat.recipients[0].id) : undefined}>
        <MessageCircleQuestion size={16} aria-hidden />
      </button>
    </IconAction>
    {!single && <div id={id} popover="auto" role="group" aria-label="Choose an agent" className={s.folderMenu}>
      {chat.recipients.map(m => <button key={m.id} type="button" onClick={()=>ask(m.id)}>{m.name}</button>)}
    </div>}
  </>;
}

type DocumentProps = {
  fragment?: string;
  agent: string;
  run?: string;
  scope?: "conversation";
};

export function Documents(props: DocumentProps) {
  return <Workspace key={JSON.stringify([props.agent, props.run])} {...props} />;
}

function Workspace({ agent, run, scope }: DocumentProps) {
  const [session, connect] = useState<Viewer & Access>();
  const [view, choose] = useState("");
  const [error, fail] = useState("");
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let stale = false;
    request<Viewer>({ agent }, { documents: "1" })
      .then((user) => {
        if (stale) return;
        const target = user.sharedView ?? run;
        if (target && !user.views.some((v) => v.id === target))
          throw Error("Workspace unavailable");
        choose(target ?? user.views.find((v) => !v.alias)?.id ?? "");
        connect({
          ...user,
          agent,
          revoke() {
            if (stale) return;
            revokeEdits(agent);
            connect(undefined);
            fail("Workspace access changed.");
          },
        });
      })
      .catch((err) => {
        if (!stale) fail(err.message);
      });
    return () => {
      stale = true;
    };
  }, [agent, run, retry]);
  if (!session)
    return (
      <div className={s.browser}>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button
              onClick={() => {
                fail("");
                refresh((n) => n + 1);
              }}
            >
              Retry
            </button>
          </>
        ) : (
          <p role="status">Opening workspace…</p>
        )}
      </div>
    );
  const documents = session.views.filter(item => !item.alias && !item.id.startsWith("knowledge/"));
  return (
    <section className={s.browser} aria-label="Agent documents">
      <div className={s.toolbar}>
        <div className={s.bar}>
          {session.sharedView || run ? (
            <strong>{session.sharedView ? documents.find(item => item.id === view)?.label
              : scope === "conversation" ? "Chat files" : "Current files"}</strong>
          ) : (
            <select aria-label="Document collection" value={view} onChange={(event) => choose(event.target.value)}>
              {documents.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          )}
          <span className={s.permission}>{session.writable ? "Can edit" : "Read only"}</span>
        </div>
      </div>
      {!view ? <p>No documents available.</p> :
        <div className={s.collection}>
          <Collection key={view} session={session} view={view}
            refreshSources={() => refresh(n => n + 1)} />
        </div>}
    </section>
  );
}

// Keep edits through client-side detours without persisting private file bodies to browser storage.
const edits = new Map<string, { agent: string; view: string; path: string; body: string; current?: Doc }>();

function revokeEdits(agent: string, view?: string) {
  for (const [key, draft] of edits) {
    if (draft.agent === agent && (!view || draft.view === view)) forgetEdit(key);
  }
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

function forgetEdit(key: string) {
  edits.delete(key);
  if (!edits.size) window.removeEventListener("beforeunload", warnBeforeUnload);
}

function Collection({
  session, view: collection, folders, refreshSources, team,
}: {
  session: Viewer & Access;
  view: string;
  folders?: Viewer["views"];
  refreshSources: () => void;
  team?: TeamFolderView & { document?: Doc; remember: (doc: Doc) => void; refreshFile: () => void };
}) {
  const router = useRouter();
  const editKey = JSON.stringify([session.viewer, session.agent, collection, team?.file, team?.creating, team?.directory]);
  const [saved] = useState(() => {
    const saved = edits.get(editKey);
    if (!saved) return;
    const grant = session.views.find(item => item.id === saved.view);
    if (grant && (grant.writable ?? session.writable) && !grant.unavailable) return saved;
  });
  const [selected, selectFolder] = useState(saved?.view ?? "");
  const pinned = session.views.filter(item => item.document);
  const view = selected || collection;
  const folder = (folders ?? pinned).find(item => item.id === view);
  const writable = !team?.document?.preview && (folder ? folder.writable : view === collection && session.writable);
  const defaultFile = folders ? undefined : session.defaultFile;
  const reader = useRef<HTMLElement>(null);
  const lastFile = useRef<HTMLButtonElement | null>(null);
  const [query, search] = useState("");
  const [refresh, reload] = useState(0);
  const [error, fail] = useState("");
  const [opened, open] = useState<Doc | undefined>(saved?.current);
  const [draft, edit] = useState<string | undefined>(saved?.body ?? (team?.creating && writable ? "" : undefined));
  // Follow the live read until editing starts. Save against the revision the operator saw.
  const current = team && draft === undefined ? team.document : opened;
  const [path, name] = useState(saved?.path ?? team?.file ?? (team?.directory ? team.directory+"/" : ""));
  const [raw, source] = useState(false);
  const [busy, wait] = useState(false);
  const connected = team?.chat?.workspacePath;
  const displayPath = connected ? team?.chat?.singleFile ? connected : connected + "/" + path : path;
  const dirty = draft !== undefined && (!current || draft !== current.body);
  useEffect(() => {
    if (dirty) {
      edits.set(editKey, { agent: session.agent, view, path, body: draft, current });
      window.addEventListener("beforeunload", warnBeforeUnload);
    } else forgetEdit(editKey);
  }, [dirty, editKey, view, path, draft, current, session.agent]);
  useEffect(() => {
    let stale = false;
    if (!defaultFile || saved) return;
    wait(true);
    request<Doc>(session, { view, file: defaultFile })
      .then(doc => {
        if (stale) return;
        open(doc);
        name(doc.path);
      })
      .catch(e => { if (!stale) fail(e.message); })
      .finally(() => { if (!stale) wait(false); });
    return () => { stale = true; };
  }, [session, view, defaultFile, saved]);
  const editing = draft !== undefined;
  const reading = !!current || editing;
  useEffect(() => {
    if (reading) {
      reader.current?.scrollTo(0, 0);
      if (!team && !reader.current?.closest(".chat-files"))
        reader.current?.scrollIntoView({ block: "start" });
      if (!team || editing) reader.current?.focus({ preventScroll: true });
    } else {
      lastFile.current?.focus();
    }
  }, [reading, current?.path, editing, !!team]);
  async function act(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      // Keep the draft and its original revision, but show the latest file if editing is cancelled.
      if ((e as { status?: number }).status === 409 && team?.file) team.refreshFile();
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function clear() {
    fail("");
    forgetEdit(editKey);
    edit(undefined);
    source(false);
  }
  async function select(file: { path: string }, target = view) {
    const latest = await request<Doc>(session, { view: target, file: file.path, ...(team && {preview:"1"}) });
    team?.remember(latest);
    selectFolder(target);
    clear();
    open(latest);
    name(file.path);
  }
  const proceed = () => !dirty || confirm("Discard unsaved changes?");
  function create(target: string) {
    if (!proceed()) return;
    clear();
    selectFolder(target);
    open(undefined);
    name("");
    edit("");
  }
  function save(body: string) {
    return act(async () => {
      const result = await request<Doc>(
        session,
        { view },
        { path, parent: current?.revision ?? null, body, asset:current?.asset },
      );
      clear();
      open(result);
      if (team) {
        team.remember(result);
        refreshSources();
        if (team.creating) router.replace(team.href(result.path), { scroll: false });
      } else reload((n) => n + 1);
    });
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className={s.layout} data-reading={reading} data-team={!!team}>
        {!team && <aside>
          <div className={s.bar} data-reading={reading}>
            <label className={s.search}>
              <Search size={15} />
              <input
                aria-label="Search files"
                placeholder="Search files"
                value={query}
                maxLength={180}
                onChange={(e) => {
                  search(e.target.value);

                }}
              />
            </label>
            <button
              aria-label="Refresh file list" title="Refresh file list"
              onClick={() => {
                fail("");
                if (pinned.length && !editing) refreshSources();
                else reload((n) => n + 1);
              }}
            >
              <RefreshCw size={15} />
            </button>
            {session.writable && <button aria-label="New file" title="New file" disabled={busy}
              onClick={() => create(collection)}><Plus size={15}/></button>}
          </div>
          {[...pinned, { id: collection, label: "" }].map(item => (
            <FileList key={item.id + ":" + query} session={session} item={item}
              query={query} refresh={refresh} busy={busy} create={() => create(item.id)}
              active={view === item.id ? current?.path : undefined}
              onOpen={(file, button) => {
                if (!proceed()) return;
                lastFile.current = button;
                void act(() => select(file, item.id));
              }}/>
          ))}
        </aside>}
        <article aria-busy={busy} ref={reader} tabIndex={-1}>
          {folders && reading && (!folder || folder.unavailable) ? <p role="alert">Source unavailable.</p> :
          draft !== undefined ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save(draft);
              }}
            >
              {current ? (
                <strong>{path}</strong>
              ) : (
                <input
                  aria-label="File path"
                  placeholder="notes/research.md"
                  value={path}
                  onChange={(e) => name(e.target.value)}
                  required
                />
              )}
              <textarea
                aria-label="Document source"
                maxLength={folder?.document?.maxLength ?? (!folders && path === defaultFile ? session.maxLength : undefined)}
                placeholder={path === defaultFile ? session.hint : undefined}
                value={draft}
                onChange={(e) => {
                  edit(e.target.value);
                }}
                spellCheck={false}
                disabled={busy}
              />
              <div className={s.bar}>
                <button
                  type="submit"
                  className={s.primary}
                  disabled={!writable || busy || !path || current?.body === draft}
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (proceed()) {
                      clear();
                      if (team?.creating) router.replace(team.href(), { scroll: false });
                    }
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : current ? (
            <>
              <div className={s.fileHeader} data-reader-header>
                {!team && <button className={s.back} aria-label="All files" title="All files" disabled={busy}
                  onClick={() => { clear(); open(undefined); }}>
                  <ArrowLeft size={17} />
                </button>}
                <div className={s.fileTitle}>
                  <h3 title={displayPath}>{team ? displayPath.split("/").at(-1) : path}</h3>
                  {team ? <small className={s.location} title={displayPath}>
                    {[connected ? undefined : folder?.label, ...displayPath.split("/").slice(0,-1)].filter(Boolean).join(" / ")}
                    {!writable && " · Read only"}
                  </small> :
                  folder ? <small>{folder.label} · {writable ? "Can edit" : "Read only"}</small>
                    : <small>{new Date(current.saved).toLocaleString()}</small>}
                  {team && current.author && current.author!=="Unknown" && <small className={s.credit}>
                    Last edited by {current.author==="dashboard" ? "Studio" : current.author}
                    {current.source!==undefined && <> · <SourceLink source={current.source}/></>}
                  </small>}
                </div>
                {team?.chat && team.chat.recipients.length > 0 &&
                  <FileQuestion chat={team.chat} folder={view.slice("knowledge/".length)} path={path} fail={fail}/>}
                {team && writable && !folder?.document && /\.(md|txt|csv|json)$/i.test(path) &&
                  <FileHistory key={current.revision} scope={[session.agent,view,path]} revision={current.revision}
                    list={(offset,signal)=>request(session,{view,edits:path,offset:String(offset)},undefined,signal)}
                    read={(event,signal)=>request(session,{view,edits:path,event},undefined,signal)}
                    review={body=>{open(current);edit(body);}}/>}
                {team && current.asset && writable && <FileActions agent={session.agent}
                  folder={view.slice("knowledge/".length)} href={team.href} fixed={folder?.fixed?.includes(path)}
                  file={{path,asset:current.asset,revision:current.revision}}/>}
                {team && <Pin kind="file" href={resourceHref(team.href(path),current.asset)} label={displayPath.split("/").pop() ?? path} />}
                {team && !folder?.paths && (folder?.archive ? <Downloads agent={session.agent}
                  folder={view.slice("knowledge/".length)} path={path} helpers={!!folder.archive.support}/> :
                  <IconAction label="Download original">
                    <a download={path.split("/").at(-1)}
                      href={"/api/workspaces/" + encodeURIComponent(session.agent) + "?" +
                        new URLSearchParams({ view, file:path, download:"1" })}><Download size={16} aria-hidden /></a>
                  </IconAction>)}
                {!team && <IconAction label="Refresh file">
                  <button disabled={busy} onClick={() => void act(() => select(current))}>
                    <RefreshCw size={16} aria-hidden />
                  </button>
                </IconAction>}
                {!team && /\.md$/i.test(path) && !raw && current.body && (
                  <MarkdownReader name={path} text={current.body} audience={
                    [folder?.label, writable ? "Can edit" : "Read only"].filter(Boolean).join(" · ")
                  } />
                )}
                {!current.preview && /\.(md|csv|json)$/i.test(path) && (
                  <IconAction label="Source" hint={raw ? "Show preview" : "Show source"}>
                    <button aria-pressed={raw} onClick={() => source(!raw)}>
                      <CodeXml size={16} aria-hidden />
                    </button>
                  </IconAction>
                )}
                {writable && (
                  <IconAction label="Edit" hint="Edit file">
                    <button disabled={busy} onClick={() => {
                      open(current);
                      edit(current.body);
                    }}>
                      <Pencil size={16} aria-hidden />
                    </button>
                  </IconAction>
                )}
              </div>
              {team?.destination && !current.preview && /\.(csv|json)$/i.test(path) &&
                <TableImport key={JSON.stringify([path,current.revision])} target={team.destination}
                  path={path} text={current.body} verify={async () => {
                    const latest = await request<Doc>(session, { view, file:path, preview:"1" });
                    return latest.revision === current.revision;
                  }} />}
              {current.preview ? <>
                <p role="status">{current.bytes?.toLocaleString()} bytes · {current.preview === "binary"
                  ? "Download the original to open this file." : "Showing the first 64 KB. Download the original for the full file."}</p>
                {current.body && <pre>{current.body}</pre>}
              </> : current.body || path !== defaultFile || team
                ? <TextPreview name={raw ? "" : path} text={current.body} workspaceHref={team?.workspaceHref}
                    fileHref={team ? relative => documentLink(path, relative, next => view === "knowledge/team" ? team.workspaceHref("/workspace/" + next) ?? team.href(next) : team.href(next)) : undefined} />
                : <p>{session.hint}</p>}
            </>
          ) : (
            <div className={s.empty}>
              <FileText size={25} />
              <strong>{busy ? "Opening file…" : team ? "Select a file" : "Select a document"}</strong>
            </div>
          )}
        </article>
      </div>
    </>
  );
}

type Listing = { files: { path: string }[]; count: number; bytes: number };

function useListing(session: Viewer & Access, item: Viewer["views"][number], query: string, page: number, refresh: number) {
  const [listing, list] = useState<Listing>();
  const [error, fail] = useState("");
  const view = item.id;
  useEffect(() => {
    if (item.unavailable) return;
    let stale = false;
    const timer = setTimeout(() => {
      request<Listing>(session, { summary: "1", view, q: query, offset: String(page * 100) })
        .then(result => {
          if (stale) return;
          fail("");
          list(result);
        })
        .catch(e => { if (!stale) fail(e.message); });
    }, query ? 150 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [session, query, page, refresh, view, item.unavailable]);
  return { listing, error };
}

function PageButtons({ page, count, go }: { page: number; count: number; go: (page: number) => void }) {
  if (!page && count <= 100) return null;
  return <div className={s.bar}>
    <button disabled={!page} onClick={() => go(page - 1)}>Previous</button>
    <button disabled={count <= (page + 1) * 100} onClick={() => go(page + 1)}>Next</button>
  </div>;
}

type FolderProps = {
  agent: string;
  folder: string;
  team: TeamFolderView;
  branch?: FolderExpansion;
  mounts?: { path: string; node: ReactNode }[];
  labels?: Map<string, string>;
};
type Child = { path: string; directory: boolean };
type DirectoryPage = {
  files: Child[];
  revealed?: Child;
  cursor?: string;
  view: Viewer["views"][number];
};

export function TeamFolder(props: FolderProps) {
  return props.branch ? <Directory {...props} branch={props.branch} /> : <Reader {...props} />;
}

// Each expanded directory observes only its immediate children. A mounted
// resource continues to own its own access check and deep link.
function Directory({ agent, folder, branch, team, mounts = [], labels, directory = "" }:
  FolderProps & { branch: FolderExpansion; directory?: string }) {
  const client = useQueryClient();
  const view = "knowledge/" + folder;
  const menu=useId();
  const prefix = directory ? directory + "/" : "";
  const revealSelected = useCallback((node: HTMLAnchorElement | null) => {
    node?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  const selected = team.selected ? team.file : undefined;
  const key = ["folder-files", agent, folder, directory];
  const pages = useInfiniteQuery({
    queryKey: key,
    initialPageParam: "",
    staleTime: 30_000,
    retry: false,
    queryFn: ({ pageParam, signal }) => request<DirectoryPage>({ agent }, {
      view, directory, ...(pageParam && { cursor: pageParam }),
      ...(selected && { reveal: selected }),
    }, undefined, signal),
    getNextPageParam: last => last.cursor,
  });
  const revoked = denied(pages.error);
  useEffect(() => {
    if (!revoked) return;
    revokeEdits(agent, view);
    client.removeQueries({ queryKey: ["workspace-file", agent, view] });
    client.removeQueries({ queryKey: ["folder", agent, folder] });
  }, [agent, client, folder, revoked, view]);

  const first = pages.data?.pages[0];
  const nodes = new Map<string, Child>();
  for (const page of pages.data?.pages ?? []) {
    for (const item of page.files) nodes.set(item.path, item);
    if (page.revealed) nodes.set(page.revealed.path, page.revealed);
  }
  // An exact link can arrive after the initial page was cached.
  const child = selected?.startsWith(prefix) ? prefix + selected.slice(prefix.length).split("/")[0] : "";
  const missing = !!child && !nodes.has(child) && !!first?.cursor;
  const reveal = useQuery({
    queryKey: [...key, "reveal", child],
    enabled: missing && !revoked,
    retry: false,
    queryFn: ({ signal }) => request<DirectoryPage>({ agent }, { view, directory, reveal: child }, undefined, signal),
  });
  if (missing && reveal.data?.revealed) nodes.set(child, reveal.data.revealed);
  const refresh = () => void client.resetQueries({ queryKey: key });
  const virtual = directory && mounts.some(m => m.path.startsWith(prefix)) &&
    (pages.error as {status?:number} | null)?.status === 404;
  if ((pages.error && !virtual) || denied(reveal.error))
    return <p role="alert">Folder unavailable. <button onClick={refresh}>Retry</button></p>;
  if (!first && !virtual) return <span className={s.pending} role="status" aria-label="Opening folder" />;
  const files = [...nodes.values()].filter(item => !item.directory);
  const folders = new Set([...nodes.values()].filter(item => item.directory).map(item => item.path));
  const links: ReactNode[] = [];
  for (const mount of mounts) {
    if (!mount.path.startsWith(prefix)) continue;
    const relative = mount.path.slice(prefix.length);
    if (!relative) links.push(mount.node);
    else if (relative.includes("/")) folders.add(prefix + relative.split("/")[0]);
    else links.push(mount.node);
  }
  const title = (path: string) => labels?.get(path + "/") ?? path.slice(prefix.length);
  const writable=first?.view.writable && !first.view.paths && !first.view.document;
  const scope = team.href();
  const drop = team.move.pending;
  const dirty = (path:string) => [...edits.values()].some(e => e.agent === agent && e.view === view && e.path === path);
  return <div className={s.tree} data-root={folder === "team" && !directory || undefined}>
    {!directory && writable && drop?.scope === scope &&
      <FileActions agent={agent} folder={folder} href={team.href}
        drop={{...drop,dirty,close:team.move.close}}/>}
    {!directory && writable && <div className={s.actions}>
      {first?.view.writable && <Link prefetch={false} aria-label={"New file in " + first.view.label}
        href={team.href(undefined, true)} title="New file"><Plus size={15} /></Link>}
      <button aria-label={"Folder actions in "+first?.view.label} title="Folder actions" popoverTarget={menu}>
        <Ellipsis size={15}/></button>
      <div id={menu} className={s.folderMenu} popover="auto" onClick={()=>document.getElementById(menu)?.hidePopover()}>
        {first?.view.writable && !first.view.paths && !first.view.document &&
          <UploadFile agent={agent} folder={folder} label={first.view.label} href={team.href}
            directory={team.selected ? team.file?.split("/").slice(0,-1).join("/") ?? "" : ""}
            database={team.canImport ? team.databaseHref : undefined}/>}
        {first?.view.writable && team.canImport && !first.view.paths && !first.view.document &&
          <RestoreFolder agent={agent} folder={folder} label={first.view.label} href={team.href}/>}
        {first?.view.writable && !first.view.paths && !first.view.document &&
          <FileActions agent={agent} folder={folder} href={team.href}/>}
      </div>
    </div>}
    <div className={s.folder}>
      {files.map(item => <Link key={item.path} prefetch={false} href={team.href(item.path)}
        {...(writable && !first.view.fixed?.includes(item.path) && /\.(md|txt|csv|json)$/i.test(item.path)
          ? team.move.start(scope,item.path) : {draggable:false})}
        ref={selected === item.path ? revealSelected : undefined}
        aria-label={item.path} title={item.path} aria-current={selected === item.path ? "page" : undefined}>
        <FileText size={14} aria-hidden /><span>{title(item.path)}</span>
      </Link>)}
      {links}
      {[...folders].sort((a,b) => title(a).localeCompare(title(b))).map(path => {
        const open = branch.isOpen(path + "/");
        const Glyph = open ? FolderOpen : Folder;
        return <div key={path} className={s.subdirectory}>
          <button type="button" aria-expanded={open} {...(writable && nodes.has(path) && team.move.destination(scope,path))} title={title(path)} onClick={() => branch.toggle(path + "/")}>
            <ChevronRight size={13} aria-hidden /><Glyph size={15} aria-hidden /><span>{title(path)}</span>
          </button>
          {writable && nodes.has(path) && <Link className={s.addChild} prefetch={false}
            aria-label={"New file in "+path} title="New file"
            href={team.href(undefined,true)+"&directory="+encodeURIComponent(path)}><Plus size={15}/></Link>}
          {open && (nodes.has(path) || mounts.some(m => m.path.startsWith(path + "/") && m.path !== path + "/")
            ? <Directory {...{ agent, folder, branch, team, mounts, labels }} directory={path} />
            : mounts.filter(m => m.path === path + "/").map(m => m.node))}
        </div>;
      })}
      {!nodes.size && !mounts.length && <p>No files yet.</p>}
      {pages.hasNextPage && <button onClick={() => void pages.fetchNextPage()} disabled={pages.isFetching}>
        {pages.isFetchingNextPage ? "Loading…" : "More files"}
      </button>}
    </div>
  </div>;
}

function Reader({ agent, folder, team }: FolderProps) {
  const router = useRouter();
  const client = useQueryClient();
  const access = useQuery({
    queryKey: ["folder", agent, folder],
    queryFn: ({ signal }) => request<Viewer>({ agent }, { folder }, undefined, signal),
    retry: false,
  });
  const revoke = useCallback(() => {
    revokeEdits(agent, "knowledge/" + folder);
    client.setQueryData(["folder", agent, folder], null);
    client.removeQueries({ queryKey: ["folder-files", agent, folder] });
    client.removeQueries({ queryKey: ["workspace-file", agent, "knowledge/" + folder] });
  }, [agent, client, folder]);
  const session = useMemo(() => !access.error && access.data ? { ...access.data, agent, revoke } : undefined,
    [access.data, access.error, agent, revoke]);
  const view = session?.views.find(v => v.id === "knowledge/" + folder);
  const pages = useInfiniteQuery({
    queryKey: ["folder-files", agent, folder, ""],
    initialPageParam: "",
    enabled: !!view && !view.unavailable && !team.file && !team.creating,
    staleTime: 30_000,
    queryFn: ({ pageParam, signal }) => request<DirectoryPage>({ agent }, {
      view: "knowledge/" + folder, directory: "", ...(pageParam && { cursor: pageParam }),
    }, undefined, signal),
    getNextPageParam: last => last.cursor,
    retry: false,
  });
  const files = pages.data?.pages.flatMap(page => page.files.filter(item => !item.directory));
  const file = !team.selected || team.creating ? undefined : team.file ?? (view?.paths ? undefined : files?.[0]?.path);
  const fileKey = (path?: string) => ["workspace-file", agent, view?.id, session?.viewer, path,team.asset];
  const document = useQuery({
    queryKey: fileKey(file),
    enabled: !!file && !!view && !view.unavailable && !denied(pages.error),
    ...(view?.paths && { gcTime: 0, staleTime: 0, refetchOnMount: "always" as const, refetchOnWindowFocus: false }),
    queryFn: ({ signal }) => request<Doc | { relocated:string;asset?:string } | { moved: { view: string; file: string } }>({ agent }, { view: view!.id, file: file!, preview:"1", ...(team.asset && {asset:team.asset}) }, undefined, signal),
    retry: false,
  });
  const revoked = denied(access.error) || denied(pages.error) || denied(document.error);
  useEffect(() => {
    if (revoked) revoke();
  }, [revoked, revoke]);

  const moved = document.data && "moved" in document.data ? document.data.moved : undefined;
  const relocated = document.data && "relocated" in document.data ? document.data : undefined;
  const destination = (moved || relocated) && session && view && !view.unavailable && !revoked && !document.error &&
    !document.isFetching && team.selected && !team.creating ? moved ? team.movedHref(moved) : resourceHref(team.href(relocated!.relocated),relocated!.asset) : undefined;
  useEffect(() => {
    if (destination) router.replace(destination, { scroll: false });
  }, [destination, router]);

  if (access.isPending) return <p role="status">Opening folder…</p>;
  if (!session || !view || view.unavailable || revoked)
    return <p role="alert">Folder unavailable. <button onClick={() => void access.refetch()}>Retry</button></p>;

  const refresh = () => void client.invalidateQueries({ queryKey: ["folder-files", agent, folder] });
  function remember(doc: Doc) {
    const queryKey = fileKey(doc.path);
    void client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, doc);
  }
  return <section className={s.browser} aria-label={view.document ? undefined : view.label}>
    {view.syncedAt && <small>{view.stale ? "Sync failed. Last synced " : "Synced "}{new Date(view.syncedAt).toLocaleString()}</small>}
    {team.creating && (!view.writable || view.document) ? <p role="status">Cannot create files here.</p> :
      !file && !team.creating ? <p role="status">{pages.error ? "Couldn’t load files." :
        !files ? "Reading folder…" : pages.data?.pages[0]?.files.length ? "Select a file" : "No files yet."}</p> :
      file && document.isPending ? <p role="status">Opening file…</p> :
      file && document.error ? <p role="alert">File unavailable. <button onClick={() => void document.refetch()}>Retry</button></p> :
      document.data && ("moved" in document.data || "relocated" in document.data) ? <p role="status">Opening moved file…</p> :
      <Collection key={JSON.stringify([session.viewer, agent, folder, file, team.creating, team.directory])} session={session}
        view={view.id} folders={[view]} refreshSources={refresh}
        team={{ ...team, file, document: view.paths && document.isFetching ? undefined : document.data,
          remember, refreshFile: () => void document.refetch() }} />}
  </section>;
}

function FileList({ session, item, query, refresh, active, busy, create, onOpen }: {
  session: Viewer & Access;
  item: Viewer["views"][number];
  query: string;
  refresh: number;
  active?: string;
  busy: boolean;
  create: () => void;
  onOpen: (file: { path: string }, button: HTMLButtonElement) => void;
}) {
  const [page, go] = useState(0);
  const { listing, error } = useListing(session, item, query, page, refresh);
  const files = item.unavailable ? <p>Source unavailable.</p> : error ? <p role="alert">{error}</p>
    : !listing ? <p>Loading…</p> : <>
      {!listing.files.length ? <p>{query ? "No matches." : "No files yet."}</p> :
        <FileTree files={listing.files} searching={!!query} renderFile={file => (
          <button key={file.path} title={file.path} aria-label={file.path}
            aria-pressed={active === file.path} disabled={busy}
            onClick={event => onOpen(file, event.currentTarget)}>
            <FileText size={15}/><span><span>{file.path.split("/").pop()}</span></span>
          </button>
        )}/>}
      <PageButtons page={page} count={listing.count} go={go} />
      {listing.count > 0 && !query && <small className={s.usage}>
        {listing.count} {listing.count === 1 ? "file" : "files"} · {listing.bytes < 1024
          ? listing.bytes + " B" : Math.ceil(listing.bytes / 1024).toLocaleString() + " KB"}
      </small>}
    </>;
  if (!item.label) return files;
  if (!item.document) return <>
    <div className={s.sourceInfo}>
      <small>{item.writable ? "Can edit" : "Read only"}{item.syncedAt && " · " + (item.stale ? "Sync failed. Last synced " : "Synced ") + new Date(item.syncedAt).toLocaleString()}</small>
      {item.writable && <button aria-label={"New file in " + item.label} disabled={busy}
        onClick={create}><Plus size={14}/></button>}
    </div>
    {files}
  </>;
  if (item.unavailable) return <p role="status">{item.label} · Offline</p>;
  if (query && !listing?.files.length && !item.label.toLowerCase().includes(query.toLowerCase())) return null;
  const path = item.document.file;
  return <button className={s.pinned} aria-pressed={active === path} disabled={busy}
    onClick={event => onOpen({path}, event.currentTarget)}>
    <LockKeyhole size={15} aria-label="Protected document"/><span>{item.label}</span><small>{path}</small>
  </button>;
}
