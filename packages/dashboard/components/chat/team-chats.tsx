"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageSquarePlus } from "lucide-react";
import type { Definition } from "@melon/agent-contract";
import { agentLabels, canChat, conversationChoices } from "../../lib/directory";
import { chatTitle } from "../../lib/chat-navigation";
import { teamLink } from "../../lib/teams";
import type { AgentView } from "../../views";
import { TeamList } from "../navigation/team-controls";
import { useActivityPage, useActivitySearch } from "../runs/use-activity-page";
import { Button } from "../ui/button";
import { ChatLoading } from "./chat-loading";
import { useTranscript } from "./chat-queries";
import { Conversation } from "./conversation";
import styles from "./conversation-footer.module.css";

export function TeamChats({ team, members, title, views }: {
  team: string; members: Definition[]; title: string; views?: ReadonlyMap<string, AgentView>;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const id = params?.get("chat") || undefined;
  const recipient = !id ? params?.get("agent") || undefined : undefined;
  const query = useTranscript(id);
  const scope = members.map(a => a.id).join(",");
  const { search, edit, q } = useActivitySearch(scope, team);
  const { page, denied, rows } = useActivityPage(scope, {
    type: "chats", team, agent: "", status: "", q,
  }, search.trim() === q);
  const names = agentLabels(members);
  const threads = rows.filter(row => row.kind === "chat" && row.conversationId && names.has(row.agentId));
  const selected = threads.find(row => row.conversationId === id);
  const writers = members.filter(canChat);
  const writer = writers.find(member => member.id === (recipient ?? selected?.agentId)) ?? writers[0];
  const start = writer && teamLink(team, "chats", { agent: writer.id });
  const latest = threads[0]?.conversationId;
  // Resolve the initial selection once. A busier thread must never replace a
  // draft or steal the conversation being read when Activity refreshes.
  const initial = latest ? teamLink(team, "chats", { chat: latest }) : start;
  useEffect(() => {
    if (!id && !recipient && !page.isPending && initial) router.replace(initial, { scroll: false });
  }, [router, initial, id, recipient, page.isPending]);

  return <>
    <TeamList label="Chats" current={id ? chatTitle(selected?.subject ?? "") || "Conversation" : "New chat"}>
      {start && <Link href={start} prefetch={false} aria-current={recipient ? "page" : undefined}>
        <MessageSquarePlus size={16} aria-hidden /> New chat
      </Link>}
      {(search || q || threads.length > 10 || page.hasNextPage) && <input className={styles.search}
        type="search" aria-label="Search chats" placeholder="Search chats" maxLength={250}
        value={search} onChange={event => edit(event.target.value)} />}
      {page.isPending ? <ChatLoading inline>Loading chats…</ChatLoading> : page.isError ?
        <p role="alert">Couldn’t load chats. <button className="result-link" onClick={() => void page.refetch()}>Retry</button></p>
        : !threads.length && <p className={styles.empty} role="status">{q ? "No matching chats." : "No chats yet."}</p>}
      {threads.map(row => {
        const source = row.scheduled ? "Scheduled" : row.source || "Dashboard";
        return <Link key={row.id} href={teamLink(team, "chats", { chat: row.conversationId })}
          prefetch={false} aria-current={row.conversationId === id ? "page" : undefined}>
          <span className={styles.thread}>
            <span>{chatTitle(row.subject) || "Untitled chat"}</span>
            <small>{names.get(row.agentId)} · {source}{row.readOnly && " · Read only"}</small>
          </span>
        </Link>;
      })}
      {!denied && page.hasNextPage && <Button disabled={page.isFetching}
        onClick={() => void page.fetchNextPage()}>Load more</Button>}
    </TeamList>
    {id || recipient
      ? <Conversation query={query} id={id} initial={recipient} title={title} views={views} team={team}
          choices={conversationChoices(members, id ? "s" : "chat")} />
      : page.isPending || initial ? <ChatLoading>Opening chat…</ChatLoading>
      : <p role="status" className={styles.empty}>{page.isError ? "Chats unavailable." : "No conversations available for this team."}</p>}
  </>;
}
