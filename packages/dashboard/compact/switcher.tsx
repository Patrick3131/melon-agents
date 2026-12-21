import { useState, useLayoutEffect, useRef } from "react";
import { ChevronRight, ChevronLeft, Check, Search } from "lucide-react";
import type { Props } from "./panel";
import type { Destination } from "./delivery";
import { AgentMark } from "./agent-mark";
import { linkedWorkspace } from "./discovery";
import s from "./compact-chat.module.css";

export function Switcher(p: Props & { mobile: boolean; verified?: string }) {
  const [query, search] = useState("");
  const [group, open] = useState<string>();
  const [filter, narrow] = useState("");
  const [expanded, expand] = useState(false);
  const [allDrafts, showDrafts] = useState(false);
  const region = useRef<HTMLElement>(null);
  const back = useRef({ top: 0, agent: "" });
  const value = group ? filter : query;
  useLayoutEffect(() => {
    const root = region.current!;
    if (!group && back.current.agent) {
      Array.from(root.querySelectorAll("button"))
        .find((b) => b.dataset.agent === back.current.agent)
        ?.focus();
      root.scrollTop = back.current.top;
    } else if (!p.mobile) root.querySelector("input")?.focus();
    else root.focus();
  }, [group, p.mobile]);
  const matches = (t: Destination, title = "") =>
    [title, t.name, t.scope, t.role, t.parent]
      .join(" ")
      .toLowerCase()
      .includes(value.trim().toLowerCase());
  const agents = [...new Set(p.targets.map((t) => t.agent))].map((agent) =>
    p.targets.filter((t) => t.agent === agent),
  );
  const suggested = (a: Destination[]) =>
    a.some((t) => t.key === p.suggestion?.key);
  const groups = agents
    .filter((a) => a.some((t) => matches(t)))
    .sort(
      (a, b) =>
        Number(suggested(b)) - Number(suggested(a)) ||
        a[0].name.localeCompare(b[0].name),
    );
  const rows = p.catalogs
    .flatMap((c) => c.rows)
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        b.id.localeCompare(a.id),
    );
  const dirty = p.drafts.filter((d) => d.text || d.attempt || d.queue?.length);
  const drafts = dirty.filter((d) => matches(d.target, d.text));
  const recent = rows.flatMap((r) => {
    const t = p.targets.find((t) => t.key === r.key);
    return t && !dirty.some((d) => d.id === r.id) && matches(t, r.subject)
      ? [{ r, t }]
      : [];
  });
  const choices = p.targets.filter((t) => t.agent === group && matches(t));
  const errors = p.catalogs.filter((c) => c.error);
  const link =
    p.current &&
    p.draft?.id &&
    p.verified === p.draft.id &&
    linkedWorkspace(p.current, p.draft.id);
  function description(t: Destination) {
    return [
      t.name,
      t.scope,
      p.targets.some(
        (other) =>
          other.key !== t.key &&
          other.scope === t.scope &&
          other.name === t.name,
      )
        ? t.parent
        : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function row(
    t: Destination,
    label: string,
    sub: string,
    current = false,
    aside = "",
  ) {
    return (
      <>
        <AgentMark name={t.name} />
        <span className={s.details}>
          <strong>{label}</strong>
          <small>{sub}</small>
        </span>
        {aside && <small>{aside}</small>}
        {current && <Check size={16} />}
      </>
    );
  }
  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-label="Chats and agents"
      className={s.history}
      onKeyDown={(e) => {
        if (group && e.key === "Escape") {
          e.preventDefault();
          open(undefined);
        }
      }}
    >
      {group && (
        <button className={s.row} onClick={() => open(undefined)}>
          <ChevronLeft size={16} />
          Back
        </button>
      )}
      <label className={s.search}>
        <Search size={16} />
        <input
          aria-label="Search agents, destinations and recent chats"
          placeholder={
            group ? "Search destinations" : "Search agents and recent chats"
          }
          value={value}
          onChange={(e) => (group ? narrow : search)(e.target.value)}
        />
      </label>
      {p.notice && <p role="status">{p.notice}</p>}
      {errors.map((c) => (
        <button key={c.source.url} className={s.row} onClick={p.refresh}>
          {c.source.name} unavailable · Retry
        </button>
      ))}
      {group ? (
        <>
          <h2>{p.targets.find((t) => t.agent === group)?.name}</h2>
          {!choices.length && <p>No matching destinations</p>}
          {choices.map((t) => (
            <button
              key={t.key}
              className={s.row}
              aria-current={p.current?.key === t.key}
              onClick={() => p.start(t)}
            >
              {row(
                t,
                t.scope,
                [t.role, t.parent].filter(Boolean).join(" · "),
                p.current?.key === t.key,
              )}
            </button>
          ))}
        </>
      ) : (
        <>
          {!!drafts.length && <h2>Drafts</h2>}
          {drafts.slice(0, allDrafts ? undefined : 3).map((d) => (
            <button
              key={d.local}
              aria-current={p.draft === d}
              className={s.row}
              onClick={() => p.select(d)}
            >
              {row(
                d.target,
                d.text || d.queue?.[0]?.text || "Unsent message",
                description(d.target),
                p.draft === d,
                d.state === "uncertain"
                  ? "Check delivery"
                  : d.state === "sending"
                    ? "Sending"
                    : d.queue?.length
                      ? "Queued"
                      : "Draft",
              )}
            </button>
          ))}
          {!allDrafts && drafts.length > 3 && (
            <button onClick={() => showDrafts(true)}>More drafts</button>
          )}
          {!!recent.length && <h2>Recent chats</h2>}
          {recent.slice(0, expanded ? undefined : 5).map(({ r, t }) => (
            <button
              key={r.id}
              className={s.row}
              aria-current={r.id === p.draft?.id}
              onClick={() => p.start(t, r.id)}
            >
              {row(
                t,
                r.subject || t.name + " chat",
                description(t),
                r.id === p.draft?.id,
                new Date(r.createdAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              )}
            </button>
          ))}
          {((!expanded && recent.length > 5) ||
            p.catalogs.some((c) => c.next)) && (
            <button
              disabled={p.busy}
              onClick={() => {
                expand(true);
                if (expanded || recent.length <= 5) p.more();
              }}
            >
              More chats
            </button>
          )}
          {!!groups.length && <h2>Agents</h2>}
          {groups.map((a) => {
            const t = a[0];
            const drill = a.length > 1 || errors.length > 0;
            return (
              <button
                className={s.row}
                key={t.agent}
                data-agent={t.agent}
                onClick={() => {
                  if (!drill) {
                    p.start(t);
                    return;
                  }
                  back.current = {
                    top: region.current!.scrollTop,
                    agent: t.agent,
                  };
                  narrow("");
                  open(t.agent);
                }}
              >
                {row(
                  t,
                  t.name,
                  a.length > 1 ? a.length + " destinations" : t.scope,
                  false,
                  suggested(a) ? "On this page" : "",
                )}
                {drill && <ChevronRight size={16} />}
              </button>
            );
          })}
          {!groups.length && !recent.length && !drafts.length && (
            <p>
              {value
                ? "No matches in loaded chats or agents"
                : !errors.length
                  ? "No agents available for this account"
                  : ""}
            </p>
          )}
          {link && <a href={link.href}>{link.label}</a>}
        </>
      )}
    </section>
  );
}
