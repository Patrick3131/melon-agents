"use client";
import { QueryClientProvider } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState, useEffect } from "react";
import { CalendarClock, MessageSquarePlus } from "lucide-react";
import type { Definition } from "@melon/agent-contract";
import { createChatClient, useChatRead, useTranscript } from "./chat/chat-queries";
import { ChatLoading } from "./chat/chat-loading";
import { Conversation } from "./chat/conversation";
import { ScheduledTasks } from "./agents/scheduled-tasks";
import { Definitions } from "./agents/definition-detail";
import type { AgentView } from "../views";
import { Launch } from "./launch";
import { Button } from "./ui/button";
import { ActivityFeed } from "./runs/activity-feed";
import { RunDetail } from "./runs/run-detail";
import { CollectionPage } from "./workspace/collection-page";
import { Teams } from "./workspace/teams";
import { Navigation, type FinderMode } from "./navigation/navigation";
import { canChat, chatHref, conversationChoices } from "../lib/directory";

export default function Workbench(props: Parameters<typeof Workspace>[0]) {
  const [client] = useState(createChatClient);
  return <QueryClientProvider client={client}>
    <Suspense fallback={<ChatLoading>Opening dashboard…</ChatLoading>}><Workspace {...props} /></Suspense>
  </QueryClientProvider>;
}

function Workspace({
  section, selected, views, streamActivity, title = "Melon Agents", newRunHref, newRunLabel = "New run", sessionBase,
}: {
  title?: string;
  newRunHref?: string;
  newRunLabel?: string;
  sessionBase?: string;
  streamActivity?: boolean;
  views?: ReadonlyMap<string, AgentView>;
  section: string;
  selected?: string;
}) {
  const router = useRouter();
  const [mode, find] = useState<FinderMode>();
  const catalog = useChatRead<Definition[]>(["directory"], "catalog?summary=1");
  const agents = catalog.data;
  const query = useTranscript(section === "s" ? selected : undefined);
  const transcript = Array.isArray(query.data) ? query.data[0] : query.data;
  const target = section === "s" ? transcript?.agentId : selected;
  const current = ["s", "agents", "chat"].includes(section) ? agents?.find(agent => agent.id === target) : undefined;
  const detail = useChatRead<Definition[]>(["definition", selected], "catalog?agent=" + encodeURIComponent(selected ?? ""), {
    enabled: !!current && (section === "agents" || section === "chat"), staleTime: 0,
  });
  const agent = detail.data?.find(a => a.id === selected);
  const index = !selected && (section === "agents" || section === "chat");
  useEffect(() => {
    if (section === "runs" && !selected) router.replace("/activity?type=runs");
    if (index) find(section === "agents" ? "browse" : "chat");
  }, [section, selected, index, router]);
  if (!agents) return catalog.error
    ? <p role="alert">Couldn’t load the directory. <Button onClick={() => void catalog.refetch()}>Try again</Button></p>
    : <ChatLoading>Opening dashboard…</ChatLoading>;
  const defs = agent ? agents.map(d => d.id === agent.id ? agent : d) : agents;
  const jobs = agents.filter(d => !canChat(d) && !d.channelOnly);
  const chat = defs.filter(canChat);
  const schedules = agents.filter(d => d.scheduling || d.workspaceSchedules);
  const start = <>
    {!!schedules.length && <Button asChild><Link href="/schedules"><CalendarClock size={15} aria-hidden /> Schedules</Link></Button>}
    {newRunHref ? <Button asChild variant="primary"><Link href={newRunHref}>{newRunLabel}</Link></Button>
      : jobs.length > 0 && <Launch defs={jobs} />}
    {!sessionBase && chat.length > 0 && <Button variant="primary" onClick={() => chat.length === 1 ? router.push(chatHref(chat[0])) : find("chat")}>
      <MessageSquarePlus size={16} aria-hidden /> New chat
    </Button>}
  </>;
  function page() {
    if (!section) return <ChatLoading>Opening dashboard…</ChatLoading>;
    if (section === "teams") return <Teams agents={defs} selected={selected} title={title} views={views}/>;
    if (section === "runs" && selected) return <RunDetail key={selected} selected={selected} defs={defs}
      views={views} streamActivity={streamActivity} newRunHref={newRunHref} sessionBase={sessionBase} />;
    if (section === "schedules") return schedules.length
      ? <ScheduledTasks agents={schedules} global /> : <p role="status">Schedules unavailable.</p>;
    if (section === "collections" && selected) return <CollectionPage agents={defs} selected={selected} key={selected} />;
    if ((section === "agents" || section === "chat") && selected && !agent) {
      return current && detail.isPending ? <ChatLoading>Opening…</ChatLoading> : <p role="status">Destination unavailable.</p>;
    }
    if (section === "agents" && agent) return <Definitions defs={defs} selected={selected}
      action={canChat(agent) ? <Button variant="primary" asChild><Link href={chatHref(agent)}>New chat</Link></Button>
        : agent.channelOnly ? <Button asChild><Link href={chatHref(agent)}>View chats</Link></Button> : <Launch defs={[agent]} />} />;
    if (selected && (section === "chat" || section === "s")) return <Conversation choices={conversationChoices(defs, section)} query={query}
      id={section === "s" ? selected : undefined} initial={section === "chat" ? selected : undefined} title={title} views={views} />;
    return <ActivityFeed agents={defs} start={start} />;
  }
  return <Navigation agents={agents} title={title} section={section} selected={selected} current={current}
    mode={mode} find={next => { find(next); if (!next && index) router.replace("/activity"); }}>
    {page()}
  </Navigation>;
}
