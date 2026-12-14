"use client";
import { useEffect, useState } from "react";
import {
  FileText,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  History,
} from "lucide-react";
import { api } from "../../lib/api";
import { TextPreview } from "../chat/project-files";
import s from "./documents.module.css";

type Viewer = {
  viewer: string;
  writable: boolean;
  views: { id: string; label: string; alias?: boolean }[];
};
type Revision = {
  path: string;
  revision: string;
  version: number;
  saved: string;
  author: string;
  run_id: string | null;
  reads?: { author: string; observed: string }[];
};
type Doc = Revision & { body: string };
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
function stamp(entry: Revision) {
  return (
    "v" +
    entry.version +
    " · " +
    entry.author +
    " · " +
    new Date(entry.saved).toLocaleString()
  );
}

export function Documents({
  agent,
  run,
  conversation,
}: {
  agent: string;
  run?: string;
  conversation?: boolean;
}) {
  return (
    <Workspace
      key={agent + "/" + (run ?? "")}
      agent={agent}
      run={run}
      conversation={conversation}
    />
  );
}

function Workspace({
  agent,
  run,
  conversation,
}: {
  agent: string;
  run?: string;
  conversation?: boolean;
}) {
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
        if (run && !user.views.some((v) => v.id === run))
          throw Error("Run unavailable");
        choose(run ?? user.views.find((v) => !v.alias)?.id ?? "");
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
        {run ? (
          <strong>
            {conversation ? "Conversation files" : "Run documents"}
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
          run={conversation ? undefined : run}
          protect={protect}
          proceed={proceed}
        />
      ) : (
        <p>
          No collections available. Start a run or conversation to create one.
        </p>
      )}
    </section>
  );
}

function Collection({
  session,
  view,
  run,
  protect,
  proceed,
}: {
  session: Viewer & Access;
  view: string;
  run?: string;
  protect: (value: boolean) => void;
  proceed: () => boolean;
}) {
  const [files, list] = useState<Revision[]>();
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const [refresh, reload] = useState(0);
  const [error, fail] = useState("");
  const [current, open] = useState<Doc>();
  const [history, versions] = useState<Revision[]>([]);
  const [past, compare] = useState<Doc>();
  const [draft, edit] = useState<string>();
  const [path, name] = useState("");
  const [raw, source] = useState(false);
  const [busy, wait] = useState(false);
  const [activity, toggle] = useState(!!run);
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      request<Revision[]>(session, {
        view,
        q: query,
        offset: String(page * 100),
        ...(activity ? { activity: "1" } : {}),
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
  }, [session, query, page, refresh, view, activity]);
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
    compare(undefined);
    source(false);
  }
  async function select(file: Revision) {
    const [latest, history, prior] = await Promise.all([
      request<Doc>(session, { view, file: file.path }),
      request<Revision[]>(session, { view, history: file.path }),
      activity
        ? request<Doc>(session, {
            view,
            file: file.path,
            revision: file.revision,
          })
        : undefined,
    ]);
    clear();
    open(latest);
    versions(history);
    name(file.path);
    if (prior && prior.revision !== latest.revision) compare(prior);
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
      versions([result, ...history]);
      reload((n) => n + 1);
    });
  }
  return (
    <>
      <div className={s.bar}>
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
        {run && (
          <button
            aria-pressed={activity}
            onClick={() => {
              toggle(!activity);
              go(0);
            }}
          >
            Run activity
          </button>
        )}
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
                versions([]);
                edit("");
                protect(true);
              }
            }}
          >
            <Plus size={15} />
            New file
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={s.layout}>
        <aside>
          {!files ? (
            <p>Loading…</p>
          ) : !files.length ? (
            <p>
              {query
                ? "No matches."
                : activity
                  ? "No file activity recorded."
                  : "No saved documents yet."}
            </p>
          ) : (
            files.map((f) => (
              <button
                key={f.revision}
                disabled={busy}
                aria-pressed={(past ?? current)?.revision === f.revision}
                onClick={() => {
                  if (proceed()) void act(() => select(f));
                }}
              >
                <FileText size={15} />
                <span>
                  {f.path}
                  <small>{stamp(f)}</small>
                  {f.reads?.map((r) => (
                    <small key={r.author}>
                      Read by {r.author} ·{" "}
                      {new Date(r.observed).toLocaleString()}
                    </small>
                  ))}
                </span>
              </button>
            ))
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
        </aside>
        <article aria-busy={busy}>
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
                value={draft}
                onChange={(e) => edit(e.target.value)}
                spellCheck={false}
                disabled={busy}
              />
              <div className={s.bar}>
                <button
                  type="submit"
                  className={s.primary}
                  disabled={busy || !path || current?.body === draft}
                >
                  Save revision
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
              <h3>{path}</h3>
              <small>{stamp(current)}</small>
              <div className={s.bar}>
                <button aria-pressed={raw} onClick={() => source(!raw)}>
                  {raw ? "Preview" : "Source"}
                </button>
                <label>
                  <History size={15} />
                  <select
                    aria-label="Compare revision"
                    disabled={busy}
                    value={past?.revision ?? ""}
                    onChange={(e) => {
                      const revision = e.target.value;
                      if (!revision) return compare(undefined);
                      void act(async () =>
                        compare(
                          await request<Doc>(session, {
                            view,
                            file: path,
                            revision,
                          }),
                        ),
                      );
                    }}
                  >
                    <option value="">History</option>
                    {history
                      .filter((h) => h.revision !== current.revision)
                      .map((h) => (
                        <option key={h.revision} value={h.revision}>
                          {stamp(h)}
                        </option>
                      ))}
                  </select>
                </label>
                {history.length < current.version && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const older = await request<Revision[]>(session, {
                          view,
                          history: path,
                          offset: String(history.length),
                        });
                        versions([
                          ...history,
                          ...older.filter(
                            (r) =>
                              !history.some((h) => h.revision === r.revision),
                          ),
                        ]);
                      })
                    }
                  >
                    Load older versions
                  </button>
                )}
                {session.writable &&
                  (past ? (
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            "Restore version " +
                              past.version +
                              " as a new revision?",
                          )
                        )
                          void save(past.body);
                      }}
                    >
                      Restore v{past.version}
                    </button>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => {
                        edit(current.body);
                        protect(true);
                      }}
                    >
                      Edit
                    </button>
                  ))}
              </div>
              <div className={past ? s.compare : undefined}>
                {past && (
                  <div>
                    <strong>Version {past.version}</strong>
                    <small>{stamp(past)}</small>
                    <TextPreview name={raw ? "" : path} text={past.body} />
                  </div>
                )}
                <div>
                  {past && (
                    <>
                      <strong>Current · v{current.version}</strong>
                      <small>{stamp(current)}</small>
                    </>
                  )}
                  <TextPreview name={raw ? "" : path} text={current.body} />
                </div>
              </div>
            </>
          ) : (
            <div className={s.empty}>
              <FileText size={25} />
              <strong>Select a document</strong>
              <p>Preview its contents and compare saved revisions.</p>
            </div>
          )}
        </article>
      </div>
      <small>
        History covers saved text files. Temporary files and individual shell
        reads may be absent.
      </small>
    </>
  );
}
