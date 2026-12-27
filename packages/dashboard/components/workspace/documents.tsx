"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileText,
  ArrowLeft,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  CodeXml,
  Pencil,
} from "lucide-react";
import { api } from "../../lib/api";
import { FileTree } from "./file-tree";
import { Pin } from "../navigation/team-controls";
import { MarkdownReader } from "../markdown-reader";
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
    document?: { file: string; maxLength: number };
    syncedAt?: string; revision?: string; stale?: boolean; unavailable?: boolean;
  }[];
};
type Doc = {
  path: string;
  body: string;
  revision: string;
  saved: string;
};
type Access = { agent: string; revoke?: () => void };
function request<T>(
  { agent, revoke }: Access,
  params: Record<string, string>,
  body?: unknown,
) {
  return api<T>(
    "workspaces/" +
      encodeURIComponent(agent) +
      "?" +
      new URLSearchParams(params),
    {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers: {
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  ).catch((err) => {
    if (err.status === 403) revoke?.();
    throw err;
  });
}
type TeamFolderView = {
  file?: string;
  creating: boolean;
  href: (path?: string, create?: boolean) => string;
  list: (branch?: ReactNode, path?: string) => ReactNode;
};
type DocumentProps = {
  fragment?: string;
  folder?: string;
  agent: string;
  run?: string;
  scope?: "conversation";
  team?: TeamFolderView;
};

export function Documents(props: DocumentProps) {
  return <Workspace key={JSON.stringify([props.agent, props.run, props.folder])} {...props} />;
}

function Workspace({ agent, run, scope, folder, team }: DocumentProps) {
  const [session, connect] = useState<Viewer & Access>();
  const [view, choose] = useState("");
  const [error, fail] = useState("");
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let stale = false;
    request<Viewer>({ agent }, folder ? { folder } : { documents: "1" })
      .then((user) => {
        if (stale) return;
        const target = folder ? "knowledge/" + folder : user.sharedView ?? run;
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
  }, [agent, run, retry, folder]);
  if (!session)
    return (
      <div className={s.browser}>
        {team?.list()}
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
  const source = folder ? session.views.find(item => item.id === view) : undefined;
  if (folder && (!source || source.unavailable)) return <>{team?.list()}<p role="status">Folder unavailable.</p></>;
  if (team && source) return <TeamFolder session={session} view={source} team={team} />;
  return (
    <section className={s.browser} aria-label={source?.label ?? "Agent documents"}>
      {!source && <div className={s.toolbar}>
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
      </div>}
      {!view ? <p>No documents available.</p> :
        <div className={s.collection}>
          <Collection key={view} session={session} view={view} folders={source && [source]}
            refreshSources={() => refresh(n => n + 1)} />
        </div>}
    </section>
  );
}

// Keep edits through client-side detours without persisting private file bodies to browser storage.
const edits = new Map<string, { agent: string; view: string; path: string; body: string; current?: Doc }>();

function revokeEdits(agent: string) {
  for (const [key, draft] of edits) if (draft.agent === agent) forgetEdit(key);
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
  team?: TeamFolderView;
}) {
  const router = useRouter();
  const editKey = JSON.stringify([session.viewer, session.agent, collection, team?.file, team?.creating]);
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
  const writable = folder ? folder.writable : view === collection && session.writable;
  const defaultFile = team ? team.file : folders ? undefined : session.defaultFile;
  const reader = useRef<HTMLElement>(null);
  const lastFile = useRef<HTMLButtonElement | null>(null);
  const [query, search] = useState("");
  const [refresh, reload] = useState(0);
  const [error, fail] = useState("");
  const [current, open] = useState<Doc | undefined>(saved?.current);
  const [draft, edit] = useState<string | undefined>(saved?.body ?? (team?.creating && writable ? "" : undefined));
  const [path, name] = useState(saved?.path ?? "");
  const [raw, source] = useState(false);
  const [busy, wait] = useState(false);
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
      reader.current?.focus({ preventScroll: true });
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
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function clear() {
    forgetEdit(editKey);
    edit(undefined);
    source(false);
  }
  async function select(file: { path: string }, target = view) {
    const latest = await request<Doc>(session, { view: target, file: file.path });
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
        { path, parent: current?.revision ?? null, body },
      );
      clear();
      open(result);
      if (team?.creating) {
        refreshSources();
        router.replace(team.href(result.path), { scroll: false });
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
                if ((folders || pinned.length) && !editing) refreshSources();
                else reload((n) => n + 1);
              }}
            >
              <RefreshCw size={15} />
            </button>
            {!folders && session.writable && <button aria-label="New file" title="New file" disabled={busy}
              onClick={() => create(collection)}><Plus size={15}/></button>}
          </div>
          {(folders ?? [...pinned, { id: collection, label: "" }]).map(item => (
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
                <div>
                  <h3>{path}</h3>
                  {team ? <small>{writable ? "You can edit" : "Read only"}</small> :
                  folder ? <small>{folder.label} · {writable ? "Can edit" : "Read only"}</small>
                    : <small>{new Date(current.saved).toLocaleString()}</small>}
                </div>
                {team && <Pin kind="file" href={team.href(path)} label={path.split("/").pop() ?? path} />}
                <button className={s.icon} aria-label="Refresh file" title="Refresh file"
                    disabled={busy} onClick={() => void act(() => select(current))}>
                    <RefreshCw size={16} />
                </button>
                {!team && /\.md$/i.test(path) && !raw && current.body && (
                  <MarkdownReader name={path} text={current.body} audience={
                    [folder?.label, writable ? "Can edit" : "Read only"].filter(Boolean).join(" · ")
                  } />
                )}
                {/\.md$/i.test(path) && (
                  <button
                    className={s.icon}
                    aria-label="Source"
                    aria-pressed={raw}
                    title={raw ? "Show preview" : "Show source"}
                    onClick={() => source(!raw)}
                  >
                    <CodeXml size={17} />
                  </button>
                )}
                {writable && (
                  <button
                    className={s.icon}
                    aria-label="Edit"
                    title="Edit"
                    disabled={busy}
                    onClick={() => {
                      edit(current.body);
                    }}
                  >
                    <Pencil size={16} />
                  </button>
                )}
              </div>
              {current.body || path !== defaultFile || team
                ? <TextPreview name={raw ? "" : path} text={current.body} />
                : <p>{session.hint}</p>}
            </>
          ) : (
            <div className={s.empty}>
              <FileText size={25} />
              <strong>{busy ? "Opening file…" : team ? "Select a file" : folders ? "Select a reference" : "Select a document"}</strong>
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

// Keep one active folder listing while only the selected reader changes.
function TeamFolder({ session, view, team }: {
  session: Viewer & Access;
  view: Viewer["views"][number];
  team: TeamFolderView;
}) {
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const [refresh, reload] = useState(0);
  const { listing, error } = useListing(session, view, query, page, refresh);
  const [first, setFirst] = useState<string>();
  useEffect(() => {
    if (!query && !page && listing) setFirst(listing.files[0]?.path);
  }, [query, page, listing]);
  const file = team.creating ? undefined : team.file ?? first;
  const tree = <div className={s.tree}>
    <div className={s.bar}>
      <input type="search" aria-label={"Search " + view.label} placeholder="Search files"
        value={query} maxLength={180} onChange={event => { search(event.target.value); go(0); }} />
      <button aria-label="Refresh file list" title="Refresh file list" onClick={() => reload(n => n + 1)}>
        <RefreshCw size={14} aria-hidden />
      </button>
      {view.writable && !view.document && <Link prefetch={false} aria-label={"New file in " + view.label}
        title="New file" href={team.href(undefined, true)}><Plus size={16} aria-hidden /></Link>}
    </div>
    {error ? <p role="alert">{error}</p> : !listing ? <p role="status">Reading folder…</p> :
      !listing.files.length ? <p>{query ? "No matches." : "No files yet."}</p> :
        <FileTree files={listing.files} searching={!!query} active={file} renderFile={entry => (
          <Link key={entry.path} prefetch={false} href={team.href(entry.path)} aria-label={entry.path}
            aria-current={file === entry.path ? "page" : undefined}>
            <FileText size={14} aria-hidden /><span>{entry.path.split("/").pop()}</span>
          </Link>
        )} />}
    {listing && <PageButtons page={page} count={listing.count} go={go} />}
  </div>;
  return <>
    {team.list(tree, file)}
    <section className={s.browser} aria-label={view.label}>
      {view.syncedAt && <small>{view.stale ? "Sync failed. Last synced " : "Synced "}{new Date(view.syncedAt).toLocaleString()}</small>}
      {team.creating && (!view.writable || view.document) ? <p role="status">Cannot create files here.</p> :
        !file && !team.creating ? <p role="status">{error || (!listing ? "Reading folder…" :
          !listing.count && !query ? "No files yet." : "Select a file.")}</p> :
        <Collection key={JSON.stringify([file, team.creating])} session={session} view={view.id} folders={[view]}
          team={{ ...team, file }} refreshSources={() => reload(n => n + 1)} />}
    </section>
  </>;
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
