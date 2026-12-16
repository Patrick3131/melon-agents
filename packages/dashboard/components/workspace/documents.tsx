"use client";
import { useEffect, useRef, useState } from "react";
import {
  FileText,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  CodeXml,
  Pencil,
} from "lucide-react";
import { api } from "../../lib/api";
import { FileTree } from "./file-tree";
import { TextPreview } from "../chat/project-files";
import s from "./documents.module.css";

type Viewer = {
  viewer: string;
  writable: boolean;
  sharedView?: string;
  fixedFile?: string;
  label?: string;
  hint?: string;
  maxLength?: number;
  views: { id: string; label: string; alias?: boolean }[];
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
  agent: string;
  run?: string;
  scope?: "conversation" | "shared";
};

export function WorkspaceSummary({ agent }: { agent: string }) {
  const [summary, show] = useState<{label: string; text: string}>();
  useEffect(() => {
    let stale = false;
    async function read() {
      const session = await request<Viewer>({agent}, {});
      if (!session.fixedFile || !session.label || stale) return;
      const [view] = session.views;
      let text = session.hint ?? "";
      if (view) {
        const doc = await request<Doc>({agent}, {view: view.id, file: session.fixedFile});
        const brief = doc.body.replace(/^#+ */gm, "").replace(/\s+/g, " ").trim();
        if (brief) text = brief.length > 240 ? brief.slice(0, 237) + "…" : brief;

      }
      if (!stale) show({label: session.label, text});
    }
    const reload = () => { void read().catch(() => { if (!stale) show(undefined); }); };
    reload();
    window.addEventListener("focus", reload);
    return () => { stale = true; window.removeEventListener("focus", reload); };
  }, [agent]);
  return summary && <section>
    <h3>{summary.label}</h3>
    <p>{summary.text}</p>
    <a href="#workspace">Open workspace</a>
  </section>;
}

export function Documents(props: DocumentProps) {
  return <Workspace key={props.agent + "/" + (props.run ?? "")} {...props} />;
}

function Workspace({ agent, run, scope }: DocumentProps) {
  const [session, connect] = useState<Viewer & Access>();
  const [view, choose] = useState("");
  const [error, fail] = useState("");
  const [retry, refresh] = useState(0);
  const [dirty, protect] = useState(false);
  const proceed = () => !dirty || confirm("Discard unsaved changes?");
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
    request<Viewer>({ agent }, {})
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
            protect(false);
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
  return (
    <section className={s.browser} aria-label="Workspace documents">
      <div className={s.bar}>
        <FolderOpen size={17} />
        {session.sharedView || run ? (
          <strong>
            {session.sharedView || scope === "shared"
              ? session.views.find((v) => v.id === view)?.label
              : scope === "conversation"
                ? "Chat files"
                : "Current files"}
          </strong>
        ) : (
          <select
            aria-label="Document collection"
            value={view}
            onChange={(e) => {
              if (proceed()) {
                protect(false);
                choose(e.target.value);
              }
            }}
          >
            {session.views
              .filter((v) => !v.alias)
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
          </select>
        )}
        <span>
          {session.viewer} · {session.writable ? "Editor" : "Reader"}
        </span>
      </div>
      {view ? (
        <Collection
          key={view}
          session={session}
          view={view}
          protect={protect}
          proceed={proceed}
        />
      ) : (
        <p>No collections available. Start a run or chat to create one.</p>
      )}
    </section>
  );
}

function Collection({
  session,
  view,
  protect,
  proceed,
}: {
  session: Viewer & Access;
  view: string;
  protect: (value: boolean) => void;
  proceed: () => boolean;
}) {
  const reader = useRef<HTMLElement>(null);
  const lastFile = useRef<HTMLButtonElement | null>(null);
  const [files, list] = useState<{ path: string }[]>();
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const [refresh, reload] = useState(0);
  const [error, fail] = useState("");
  const [current, open] = useState<Doc>();
  const [draft, edit] = useState<string>();
  const [path, name] = useState("");
  const [raw, source] = useState(false);
  const [busy, wait] = useState(false);
  useEffect(() => {
    let stale = false;
    if (session.fixedFile) {
      request<Doc>(session, { view, file: session.fixedFile })
        .then(doc => {
          if (stale) return;
          open(doc);
          name(doc.path);
        })
        .catch(e => { if (!stale) fail(e.message); });
      return () => { stale = true; };
    }
    const timer = setTimeout(() => {
      request<{ path: string }[]>(session, {
        view,
        q: query,
        offset: String(page * 100),
      })
        .then((result) => {
          if (!stale) list(result);
        })
        .catch((e) => {
          if (!stale) fail(e.message);
        });
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [session, query, page, refresh, view]);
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
  async function select(file: { path: string }) {
    const latest = await request<Doc>(session, { view, file: file.path });
    clear();
    open(latest);
    name(file.path);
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
      {!session.fixedFile && <div className={s.bar} data-reading={reading}>
        <label className={s.search}>
          <Search size={15} />
          <input
            aria-label="Search files"
            placeholder="Search files"
            value={query}
            maxLength={180}
            onChange={(e) => {
              search(e.target.value);
              go(0);
            }}
          />
        </label>
        <button
          aria-label="Refresh file list"
          onClick={() => {
            fail("");
            reload((n) => n + 1);
          }}
        >
          <RefreshCw size={15} />
        </button>
        {session.writable && (
          <button
            disabled={busy}
            onClick={() => {
              if (proceed()) {
                clear();
                open(undefined);
                name("");
                edit("");
                protect(true);
              }
            }}
          >
            <Plus size={15} />
            New file
          </button>
        )}
      </div>}
      {error && <p role="alert">{error}</p>}
      {!session.fixedFile && current && draft === undefined && (
        <div className={s.back}>
          <button
            disabled={busy}
            onClick={() => {
              clear();
              open(undefined);
            }}
          >
            <FolderOpen size={15} /> All files
          </button>
        </div>
      )}
      <div className={s.layout} data-reading={reading || !!session.fixedFile} data-single={session.fixedFile || undefined}>
        {!session.fixedFile && <aside>
          {!files ? (
            <p>Loading…</p>
          ) : !files.length ? (
            <p>{query ? "No matches." : "No saved documents yet."}</p>
          ) : (
            <FileTree
              files={files}
              searching={!!query}
              renderFile={(f) => (
                <button
                  key={f.path}
                  title={f.path}
                  aria-label={f.path}
                  aria-pressed={current?.path === f.path}
                  disabled={busy}
                  onClick={(event) => {
                    if (!proceed()) return;
                    lastFile.current = event.currentTarget;
                    void act(() => select(f));
                  }}
                >
                  <FileText size={15} />
                  <span>
                    <span>{f.path.split("/").pop()}</span>
                  </span>
                </button>
              )}
            />
          )}
          {(page > 0 || files?.length === 100) && (
            <div className={s.bar}>
              <button disabled={!page} onClick={() => go(page - 1)}>
                Previous
              </button>
              <button
                disabled={files?.length !== 100}
                onClick={() => go(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </aside>}
        <article aria-busy={busy} ref={reader} tabIndex={-1}>
          {draft !== undefined ? (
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
                maxLength={session.maxLength}
                placeholder={session.hint}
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
              <div className={s.fileHeader}>
                <div>
                  <h3>{path}</h3>
                  <small>{new Date(current.saved).toLocaleString()}</small>
                </div>
                {session.fixedFile && (
                  <button className={s.icon} aria-label="Refresh file" title="Refresh file"
                    disabled={busy} onClick={() => reload(n => n + 1)}>
                    <RefreshCw size={16} />
                  </button>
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
                {session.writable && (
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
              {current.body || !session.fixedFile
                ? <TextPreview name={raw ? "" : path} text={current.body} />
                : <p>{session.hint}</p>}
            </>
          ) : (
            <div className={s.empty}>
              <FileText size={25} />
              <strong>{session.fixedFile ? (error ? "File unavailable" : "Opening file…") : "Select a document"}</strong>
            </div>
          )}
        </article>
      </div>
    </>
  );
}
