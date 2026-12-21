import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { scopeKey } from "./delivery";
import type { Props, Row } from "./panel";
import s from "./compact-chat.module.css";
export function title(r?: Row) {
  return r?.subject?.split(/\s+Record ID:/)[0] || "Conversation";
}

export function Switcher(
  p: Props & {
    history: boolean;
    mobile: boolean;
    rows?: Row[];
    show: (v: "new" | undefined) => void;
  },
) {
  const {
    history,
    mobile,
    rows,
    show,
    targets,
    current: t,
    draft: { id },
  } = p;
  const key = scopeKey(t);
  const [search, filter] = useState("");
  const same = p.drafts.filter((item) => scopeKey(item.target) === key);
  const matches = (value: string) =>
    value.toLowerCase().includes(search.toLowerCase().trim());
  const selected = rows?.find((r) => r.id === id);
  const dirty = same.filter((x) => !x.id && (x.text || x.attempt));
  const historyRows = (rows ?? []).filter((r) =>
    matches(title(r) + " " + t.name),
  );
  const localRows = dirty.filter((x) =>
    matches(
      (x.text.trim().slice(0, 65) || x.target.context?.label || "New chat") +
        " " +
        t.name,
    ),
  );
  const choices = targets.filter((x) =>
    matches(x.name + " " + x.role + " " + x.scope),
  );
  const home =
    p.studio +
    (id
      ? "/s/" + encodeURIComponent(id)
      : "/chat/" + encodeURIComponent(t.agent));
  const handoff =
    id && t.handoff
      ? t.handoff +
        (t.handoff.includes("?") ? "&" : "?") +
        new URLSearchParams({
          chat: id,
          chatScope: t.endpoint.split("/").pop()!,
        })
      : undefined;
  return (
    <section className={s.history}>
      <h2>{history ? "Conversations" : "Start a chat"}</h2>
      <input
        aria-label="Search"
        placeholder={
          history
            ? "Search this scope by title or agent"
            : "Find an agent or workspace"
        }
        value={search}
        onChange={(e) => filter(e.target.value)}
        autoFocus={!mobile}
      />
      {history && (
        <>
          <button onClick={() => show("new")}>Change scope or agent</button>
          {targets
            .filter(
              (x) => scopeKey(x) !== key && matches(x.scope + " " + x.name),
            )
            .map((x) => (
              <button
                key={scopeKey(x)}
                onClick={() => {
                  const found = p.drafts.find(
                    (item) => scopeKey(item.target) === scopeKey(x),
                  );
                  if (found) p.select(found);
                  else p.start(x);
                }}
              >
                <strong>Open {x.scope} chat</strong>
                <small>{x.role}</small>
              </button>
            ))}
          {rows && (
            <>
              {localRows.map((x) => (
                <button
                  key={x.local}
                  onClick={() => {
                    p.select(x);
                    show(undefined);
                  }}
                >
                  <strong>
                    {x.text.trim().slice(0, 65) ||
                      x.target.context?.label ||
                      "New chat"}
                  </strong>
                  <small>Unsent · {t.scope}</small>
                </button>
              ))}
              {historyRows.map((r) => {
                const local = same.find((x) => x.id === r.id);
                return (
                  <button
                    key={r.id}
                    aria-current={id === r.id}
                    onClick={() => {
                      p.start(t, r.id);
                      show(undefined);
                    }}
                  >
                    <strong>{title(r)}</strong>
                    <small>
                      {local?.text || local?.attempt ? "Unsent · " : ""}
                      {new Date(r.createdAt).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </small>
                  </button>
                );
              })}
              {!historyRows.length && !localRows.length && (
                <p>
                  {search
                    ? "No matching conversations."
                    : "No conversations yet."}
                </p>
              )}
              {(!id || selected) && (
                <a href={home} target="_blank" rel="noopener noreferrer">
                  Open in Studio <ExternalLink size={14} />
                </a>
              )}
              {handoff && selected && (
                <a href={handoff}>Open in linked workspace</a>
              )}
            </>
          )}
        </>
      )}
      {!history && !choices.length && <p>No matching agents.</p>}
      {!history &&
        choices.map((x) => (
          <button key={scopeKey(x)} onClick={() => p.start(x)}>
            <strong>
              {x.role} · {x.scope}
            </strong>
            <small>{x.name}</small>
          </button>
        ))}
    </section>
  );
}
