"use client";
import { useEffect, useRef, useState } from "react";
import {
  FileText,
  FolderOpen,
  ArrowLeft,
  Library,
  Table2,
  LockKeyhole,
  ChevronRight,
  Folder,
  Plus,
  RefreshCw,
  Search,
  CodeXml,
  Pencil,
} from "lucide-react";
import { api } from "../../lib/api";
import { ChatResults } from "../chat/chat-results";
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
  results?: boolean;
  resources?: import("@melon/agent-contract").WorkspaceResource[];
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
  agent: string;
  run?: string;
  scope?: "conversation";
};

export function Documents(props: DocumentProps) {
  return <Workspace key={props.agent + "/" + (props.run ?? "")} {...props} />;
}

function Workspace({ agent, run, scope, fragment }: DocumentProps) {
  const [session, connect] = useState<Viewer & Access>();
  const [view, choose] = useState("");
  const [error, fail] = useState("");
  const [retry, refresh] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const dirty = Object.values(drafts).some(Boolean);
  const [current, switchTo] = useState("documents");
  const section = fragment === undefined ? current : /^#workspace\/(results|data)(\/|$)/.test(fragment) ? "data" :
    fragment === "#workspace/sources" ? "knowledge" : "documents";
  const [visited, show] = useState(section === "knowledge");
  const [opened, open] = useState(false);
  useEffect(() => {
    if (section === "knowledge") show(true);
    if (section === "documents" && fragment !== "#workspace") open(true);
  }, [fragment, section]);
  const indexOnly = !!fragment && !visited && section !== "knowledge";
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    function navigate(event: MouseEvent) {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !(event.target instanceof Element)
      )
        return;
      if (event.target.closest(".chat-tabs")) return;
      const link = event.target.closest(
        'a[href]:not([target="_blank"]), [role="tab"], .tabs button',
      );
      if (link && !confirm("Discard unsaved changes?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", navigate, true);
    };
  }, [dirty]);
  useEffect(() => {
    let stale = false;
    request<Viewer>({ agent }, indexOnly ? { index: "1" } : {})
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
            setDrafts({});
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
  }, [agent, run, retry, indexOnly]);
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
  const sources = session.views.filter(item => item.id.startsWith("knowledge/") && !item.document);
  const documents = session.views.filter(item => !item.alias && !item.id.startsWith("knowledge/"));
  const knowledge = section === "knowledge" && sources.length > 0;
  const data = section === "data" && !!session.results;
  const resources = session.resources ?? [];
  const indexed = resources.length > 0 && !!fragment;
  const landing = indexed && fragment === "#workspace";
  const selected = fragment?.startsWith("#workspace/data/")
    ? resources.find(r => encodeURIComponent(r.id) === fragment.split("/")[2])
    : resources.find(r => r.highlights) ?? resources[0];
  const results = session.results && !run;
  function change(next: string) {
    if (fragment !== undefined) {
      location.hash = next === "data" ? "workspace/results" : next === "knowledge" ? "workspace/sources" : indexed ? "workspace/documents" : "workspace";
    } else switchTo(next);
    if (next === "knowledge") show(true);
  }
  function panel(key: string, folders?: Viewer["views"]) {
    if (!session) return null;
    return <div key={key} className={s.collection} hidden={landing || data || knowledge !== !!folders}>
      <Collection session={session} view={key} folders={folders} refreshSources={() => refresh(n => n + 1)}
        protect={value => setDrafts(previous => ({ ...previous, [key]: value }))}
        proceed={() => !drafts[key] || confirm("Discard unsaved changes?")}/>
    </div>;
  }
  return (
    <section className={s.browser} aria-label="Workspace documents">
      {landing && <div className={s.index}>
        <h3>Workspace</h3>
        <p>Open a collection to see its contents and access.</p>
        {resources.map(resource => <a key={resource.id} href={"#workspace/data/" + encodeURIComponent(resource.id)}>
          <Table2 size={18}/><span><strong>{resource.name}</strong><small>{resource.audience}</small></span><ChevronRight size={16}/>
        </a>)}
        {(documents.length > 0 || sources.length > 0) && <h3>Files</h3>}
        {!!documents.length && <a href="#workspace/documents"><FolderOpen size={18}/><span><strong>Documents</strong>
          <small>{documents.find(d => d.id === view)?.label}</small></span><ChevronRight size={16}/></a>}
        {!!sources.length && <a href="#workspace/sources"><Library size={18}/><span><strong>Shared folders</strong>
          {sources.map(source => <small key={source.id}>{source.label}{source.writable !== undefined && (" · " + (source.unavailable ? "Unavailable" : source.writable ? "Can edit" : "Read only"))} {source.audience && "· " + source.audience}</small>)}
        </span><ChevronRight size={16}/></a>}
      </div>}
      {!landing && <div className={s.toolbar}>
      {indexed ? <a className={s.returnLink} href="#workspace"><ArrowLeft size={15}/> Workspace</a> : (sources.length > 0 || results) && (
        <nav className={s.sections} aria-label="Workspace sections">
          <button aria-pressed={section === "documents"} onClick={() => change("documents")}>
            <FolderOpen size={15}/> Documents
          </button>
          {sources.length > 0 && <button aria-pressed={knowledge} onClick={() => change("knowledge")}>
            <Library size={15}/> Sources
          </button>}
          {results && <button aria-pressed={data} onClick={() => change("data")}>
            <Table2 size={15}/> Results
          </button>}
        </nav>
      )}
      {!data && !knowledge && <div className={s.bar}>
          {session.sharedView || run ? (
            <strong>{session.sharedView ? documents.find(item => item.id === view)?.label
              : scope === "conversation" ? "Chat files" : "Current files"}</strong>
          ) : (
            <select aria-label="Document collection" value={view} onChange={(event) => {
              if (!drafts[view] || confirm("Discard unsaved changes?")) {
                setDrafts(previous => ({...previous, [view]: false}));
                choose(event.target.value);
              }
            }}>
              {documents.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          )}
          <span className={s.permission}>{session.writable ? "Can edit" : "Read only"}</span>
      </div>}
      </div>}
      {data && <div className={s.data}>{indexed && !selected ? <p role="status">Collection unavailable.</p> :
        <ChatResults agent={agent} resource={selected} inChat={scope === "conversation"}
          target={fragment?.startsWith("#workspace/results/") ? fragment.split("/")[2] : fragment?.split("/")[3]}/>}</div>}
      {!landing && !data && !knowledge && !view && <p>No collections available. Start a run or chat to create one.</p>}
      {view && (opened || (!landing && !knowledge && !data)) && panel(view)}
      {visited && sources.length > 0 && panel("knowledge", sources)}
    </section>
  );
}

function Collection({
  session, view: collection, folders, refreshSources, protect, proceed,
}: {
  session: Viewer & Access;
  view: string;
  folders?: Viewer["views"];
  refreshSources: () => void;
  protect: (value: boolean) => void;
  proceed: () => boolean;
}) {
  const [selected, selectFolder] = useState("");
  const pinned = session.views.filter(item => item.document);
  const view = selected || collection;
  const folder = (folders ?? pinned).find(item => item.id === view);
  const writable = view === collection ? session.writable : folder?.writable;
  const defaultFile = folders ? undefined : session.defaultFile;
  const reader = useRef<HTMLElement>(null);
  const lastFile = useRef<HTMLButtonElement | null>(null);
  const [query, search] = useState("");
  const [refresh, reload] = useState(0);
  const [error, fail] = useState("");
  const [current, open] = useState<Doc>();
  const [draft, edit] = useState<string>();
  const [path, name] = useState("");
  const [raw, source] = useState(false);
  const [busy, wait] = useState(false);
  useEffect(() => {
    let stale = false;
    if (!defaultFile) return;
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
  }, [session, view, defaultFile]);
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
    protect(false);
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
  function create(target: string) {
    if (!proceed()) return;
    clear();
    selectFolder(target);
    open(undefined);
    name("");
    edit("");
    protect(true);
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
                if (folders || pinned.length) refreshSources();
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
              query={query} refresh={refresh} busy={busy} single={!folders || folders.length === 1} create={() => create(item.id)}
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
                  protect(!current || e.target.value !== current.body);
                }}
                spellCheck={false}
                disabled={busy}
              />
              <div className={s.bar}>
                <button
                  type="submit"
                  className={s.primary}
                  disabled={busy || !path || current?.body === draft}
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

function FileList({ session, item, query, refresh, active, busy, single, create, onOpen }: {
  session: Viewer & Access;
  item: Viewer["views"][number];
  query: string;
  refresh: number;
  active?: string;
  busy: boolean;
  single: boolean;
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
  if (item.document) {
    if (item.unavailable) return <p role="status">{item.label} · Offline</p>;
    if (query && !listing?.files.length && !item.label.toLowerCase().includes(query.toLowerCase())) return null;
    const path = item.document.file;
    return <button className={s.pinned} aria-pressed={active === path} disabled={busy}
      onClick={event => onOpen({path}, event.currentTarget)}>
      <LockKeyhole size={15} aria-label="Protected document"/><span>{item.label}</span><small>{path}</small>
    </button>;
  }
  return <div className={s.folder}>
    <details open={single || !!query || !!active}>
      <summary title={item.label}>
        <ChevronRight size={13}/><Folder size={15}/><span>{item.label}</span>
        {item.unavailable ? <small>Offline</small> : item.stale ? <small>Stale</small>
          : !item.writable && <LockKeyhole size={12} aria-label="Read only"/>}
      </summary>
      <div className={s.contents}>
        {!item.unavailable && <div className={s.sourceInfo}>
          {item.syncedAt ? <small title={"Revision " + item.revision}>
            {item.stale ? "Sync failed · Last synced " : "Synced "}
            <time dateTime={item.syncedAt}>{new Date(item.syncedAt).toLocaleString(undefined,
              { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
          </small> : <small>{item.writable ? "Can edit" : "Read only"}</small>}
          {item.writable && !item.document && <button aria-label={"New file in " + item.label} disabled={busy}
            onClick={create}><Plus size={14}/></button>}
        </div>}
        {files}
      </div>
    </details>
  </div>;
}
