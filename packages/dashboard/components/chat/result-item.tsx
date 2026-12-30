import type { Definition, ResultItem, ResultTable } from "@melon/agent-contract";
import { MessageSquarePlus } from "lucide-react";
import { refreshHistory } from "../runs/use-activity-page";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveReturnDraft } from "../../lib/draft-return";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { workspaceFileHref } from "../../lib/teams";
import { resultUrl } from "../../lib/results-csv";
import { activityChatHref, recordDraftKey, writableConversations } from "../../lib/chat-navigation";
import { ChatComposer } from "./chat-composer";
import s from "./chat-results.module.css";

export const resultsPath = (agent: string, resource?: string) =>
  "conversations?agent=" + encodeURIComponent(agent) + "&results=1" +
  (resource ? "&resource=" + encodeURIComponent(resource) : "");

export function useLinkedRecord(agent: string, resource: string, record?: string) {
  const path = resultsPath(agent, resource) + "&" + new URLSearchParams({ record:record ?? "" });
  const result = useQuery({
    queryKey: ["results", agent, resource, path],
    queryFn: ({ signal }) => api<ResultTable[]>(path, { signal }),
    enabled: !!record && !!resource, retry: false,
  });
  const table = !result.error && result.data?.find(t => t.id === resource);
  return { table, pending: result.isPending };
}

function questionKey(agent: string, table: string, item: string) {
  return JSON.stringify(["result-destination", agent, table, item]);
}

export type ResultTeam = { name: string; members: Definition[] };

function sourceHref(agent: string, conversationId: string, turnId?: string, team?: ResultTeam) {
  const member = team?.members.find(m => m.id === agent);
  return activityChatHref({ conversationId, turnId }, member?.groups, team?.name)!;
}

function FollowUp({ agent, table, item, href, team }: {
  agent: string; table: ResultTable; item: ResultItem; href?: string; team?: ResultTeam;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const recipients = table.recipients ?? [];
  const destinationKey = questionKey(agent, table.id, item.id);
  const [initial] = useState(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(destinationKey) ?? "null");
      if (typeof value?.recipient === "string" && typeof value.resume === "string")
        return { recipient: String(value.recipient), resume: String(value.resume) };
    } catch { /* Start with an empty selection if storage is unavailable. */ }
    return { recipient: recipients.find(r => r.id === item.contributors.at(-1)?.agent)?.id ?? recipients[0]?.id,
      resume: "" };
  });
  const [recipient, choose] = useState(initial.recipient);
  const [resume, setResume] = useState(initial.resume);
  const draftKey = recordDraftKey(agent, table.id, item.id, recipient, resume);
  const referenceKey = draftKey + ":reference";
  const [detachments, remember] = useState<Record<string, boolean>>({});
  const attach = !(detachments[referenceKey] ?? (sessionStorage.getItem(referenceKey) === "off"));
  const composer = useRef<HTMLElement>(null);
  useEffect(() => {
    const field = composer.current?.querySelector("textarea");
    if (!field) return;
    field.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => field.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [draftKey]);
  const [pending, setPending] = useState(false);
  const retry = useRef<{ request: string; key: string } | null>(null);
  const to = recipients.find(r => r.id === recipient);
  const chats = writableConversations(item, recipient);
  const newChat = attach ? "New linked chat" : "New chat";
  const available = !!to && (!resume || chats.has(resume));
  return <section ref={composer} className={s.question} aria-label={"Ask about " + item.title}
    onChange={event => {
      if (!(event.target instanceof HTMLTextAreaElement)) return;
      if (!event.target.value.trim()) {
        sessionStorage.removeItem(destinationKey);
        return;
      }
      sessionStorage.setItem(destinationKey, JSON.stringify({ recipient, resume }));
      if (href) saveReturnDraft({ href: href + "&" + new URLSearchParams({ draft: item.id }), agent: recipient, key: draftKey });
    }}>
    <fieldset disabled={pending}>
      <label>Ask
        <select value={recipient} onChange={event => { choose(event.target.value); setResume(""); }}>
          {!to && <option value={recipient}>Unavailable</option>}
          {recipients.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      {chats.size || resume ? <label>Conversation
        <select value={resume} onChange={event => setResume(event.target.value)}>
          <option value="">{newChat}</option>
          {resume && !chats.has(resume) && <option value={resume}>Chat unavailable</option>}
          {[...chats].map(([id, date]) =>
            <option key={id} value={id}>Continue · {new Date(date).toLocaleString()} · {id.slice(-6)}</option>)}
        </select>
      </label> : <span>{newChat}</span>}
      <label><input type="checkbox" checked={attach} onChange={e => {
        sessionStorage.setItem(referenceKey, e.target.checked ? "on" : "off");
        remember({ ...detachments, [referenceKey]: !e.target.checked });
      }} /> Include reference to “{item.title}”</label>
    </fieldset>
    {!available && <p role="alert">This destination is unavailable. Choose a different agent or chat.</p>}
    {available && <ChatComposer key={draftKey} name={to.name} status="idle"
      draftKey={draftKey}
      placeholder={attach ? "Ask a question or suggest a next step…" : "Write a message…"}
      send={async text => {
        setPending(true);
        try {
          const tables = await api<ResultTable[]>(resultsPath(agent, table.id) + "&" + new URLSearchParams({ record: item.id }));
          const latest = tables.find(t => t.id === table.id);
          const current = latest?.items?.find(i => i.id === item.id);
          if (!current || !latest?.recipients?.some(r => r.id === recipient) ||
              (resume && !writableConversations(current, recipient).has(resume)))
            throw new Error("The record or destination is no longer available. Refresh results and try again.");
          const message = attach ? text + "\n\n" + latest.name + " ID: " + current.id : text;
          const path = resume ? "/" + encodeURIComponent(resume) + "?action=send" : "?agent=" + encodeURIComponent(recipient);
          const request = JSON.stringify([path, message]);
          if (retry.current?.request !== request) retry.current = { request, key: crypto.randomUUID() };
          const result = await api<{ id?: string }>("conversations" + path, {
            method: "POST",
            headers: { "content-type": "application/json", "x-melon-workbench": "dashboard" },
            body: JSON.stringify({ text: message, key: retry.current.key, turnPolicy: "queue" }),
          });
          // Follow-ups return an acknowledgement. Only a fresh chat returns its ID.
          const chat = resume || result.id;
          if (!chat) throw new Error("Chat unavailable. Retry with this draft.");
          retry.current = null;
          if (sessionStorage.getItem(draftKey)?.trim() === text) {
            sessionStorage.removeItem(destinationKey);
            sessionStorage.removeItem(referenceKey);
          }
          refreshHistory(client, recipient);
          void client.invalidateQueries({ queryKey: ["conversation", chat] });
          router.push(sourceHref(recipient, chat, undefined, team));
        } finally { setPending(false); }
      }} />}
  </section>;
}

export function RecordDetail({ item, table, agent, asking, onAsk, href, team }: {
  item: ResultItem; table: ResultTable; agent: string;
  asking: boolean; onAsk: () => void; href?: string; team?: ResultTeam;
}) {
  const latest = item.contributors.at(-1);
  const resume = typeof window !== "undefined" && sessionStorage.getItem(questionKey(agent, table.id, item.id));
  return <article className={s.record}>
    <div className={s.row}>
      <h3 className={s.title}>
        <span>{item.title}{item.subtitle && <small>{item.subtitle}</small>}</span>
        {latest && <small>{latest.name} · <time dateTime={latest.date}>{new Date(latest.date).toLocaleDateString()}</time></small>}
      </h3>
      {!!table.recipients?.length && <button className={s.ask} type="button" aria-expanded={asking} onClick={onAsk}>
        {!asking && <MessageSquarePlus size={15} aria-hidden/>} {asking ? "Hide draft" : resume ? "Resume draft" : "Ask"}
      </button>}
    </div>
    <div className={s.body}>
      {asking && !!table.recipients?.length && <FollowUp agent={agent} item={item} table={table} href={href} team={team} />}
      {item.contributors.map((c, i) => <div key={i} className={s.contribution}>
        <strong>{c.name}</strong> · <time dateTime={c.date}>{new Date(c.date).toLocaleString()}</time>
        {c.conversationId && <> · <Link prefetch={false}
          href={sourceHref(c.agent, c.conversationId, c.turnId, team)}>Open conversation</Link></>}
        {c.note && <p>{c.note}</p>}
      </div>)}
      {!!item.details?.length && <dl>{item.details.map(({ label, value, agent: owner }, i) => {
        const contributor = owner ?? (item.contributors.length === 1 ? item.contributors[0].agent : undefined);
        const file = team && workspaceFileHref(team.name, team.members, contributor, value);
        if (file) return <div key={i}><dt>{label}</dt><dd><Link prefetch={false} href={file}>{value}</Link></dd></div>;
        const url = resultUrl({ label, href: value });
        return <div key={i}><dt>{label}</dt><dd>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{value}</a> : value}</dd></div>;
      })}</dl>}
      <details className={s.footer}><summary>Reference</summary><code>{item.id}</code></details>
    </div>
  </article>;
}
