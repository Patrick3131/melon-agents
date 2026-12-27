"use client";
import { useEffect, useRef, useState } from "react";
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
type DocumentProps = {
  fragment?: string;
  folder?: string;
  agent: string;
  run?: string;
  scope?: "conversation";
};

export function Documents(props: DocumentProps) {
  return <Workspace key={JSON.stringify([props.agent, props.run, props.folder])} {...props} />;
}

function Workspace({ agent, run, scope, folder }: DocumentProps) {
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
            if (target) forgetEdit(JSON.stringify([agent, target]));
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
  if (folder && (!source || source.unavailable)) return <p role="status">Folder unavailable.</p>;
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
const edits = new Map<string, { view: string; path: string; body: string; current?: Doc }>();

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

function forgetEdit(key: string) {
  edits.delete(key);
  if (!edits.size) window.removeEventListener("beforeunload", warnBeforeUnload);
}

function Collection({
  session, view: collection, folders, refreshSources,
}: {
  session: Viewer & Access;
  view: string;
  folders?: Viewer["views"];
  refreshSources: () => void;
}) {
  const editKey = JSON.stringify([session.agent, collection]);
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
  const defaultFile = folders ? undefined : session.defaultFile;
  const reader = useRef<HTMLElement>(null);
  const lastFile = useRef<HTMLButtonElement | null>(null);
  const [query, search] = useState("");
  const [refresh, reload] = useState(0);
  const [error, fail] = useState("");
  const [current, open] = useState<Doc | undefined>(saved?.current);
  const [draft, edit] = useState<string | undefined>(saved?.body);
  const [path, name] = useState(saved?.path ?? "");
  const [raw, source] = useState(false);
  const [busy, wait] = useState(false);
  const dirty = draft !== undefined && (!current || draft !== current.body);
  useEffect(() => {
    if (dirty) {
      edits.set(editKey, { view, path, body: draft, current });
      window.addEventListener("beforeunload", warnBeforeUnload);
    } else forgetEdit(editKey);
  }, [dirty, editKey, view, path, draft, current]);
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
      if (!reader.current?.closest(".chat-files"))
        reader.current?.scrollIntoView({ block: "start" });
      reader.current?.focus({ preventScroll: true });
    } else {
      lastFile.current?.focus();
    }
  }, [reading, current?.path, editing]);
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
      reload((n) => n + 1);
    });
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className={s.layout} data-reading={reading}>
        <aside>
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
        </aside>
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
                maxLength={folder?.document?.maxLength ?? (path === defaultFile ? session.maxLength : undefined)}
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
                    if (proceed()) clear();
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : current ? (
            <>
              <div className={s.fileHeader} data-reader-header>
                <button className={s.back} aria-label="All files" title="All files" disabled={busy}
                  onClick={() => { clear(); open(undefined); }}>
                  <ArrowLeft size={17} />
                </button>
                <div>
                  <h3>{path}</h3>
                  {folder ? <small>{folder.label} · {writable ? "Can edit" : "Read only"}</small>
                    : <small>{new Date(current.saved).toLocaleString()}</small>}
                </div>
                <button className={s.icon} aria-label="Refresh file" title="Refresh file"
                    disabled={busy} onClick={() => void act(() => select(current))}>
                    <RefreshCw size={16} />
                </button>
                {/\.md$/i.test(path) && !raw && current.body && (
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
              {current.body || path !== defaultFile
                ? <TextPreview name={raw ? "" : path} text={current.body} />
                : <p>{session.hint}</p>}
            </>
          ) : (
            <div className={s.empty}>
              <FileText size={25} />
              <strong>{busy ? "Opening file…" : folders ? "Select a reference" : "Select a document"}</strong>
            </div>
          )}
        </article>
      </div>
    </>
  );
}

type Listing = { files: { path: string }[]; count: number; bytes: number };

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
  const [listing, list] = useState<Listing>();
  const [page, go] = useState(0);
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
      {(page > 0 || listing.count > 100) && <div className={s.bar}>
        <button disabled={!page} onClick={() => go(page - 1)}>Previous</button>
        <button disabled={listing.count <= (page + 1) * 100} onClick={() => go(page + 1)}>Next</button>
      </div>}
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
