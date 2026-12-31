"use client";
import { QueryClientProvider } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, useEffect } from "react";
import { MessageSquarePlus } from "lucide-react";
import type { Definition } from "@melon/agent-contract";
import { createChatClient, useChatRead, useTranscript } from "./chat/chat-queries";
import { ChatLoading } from "./chat/chat-loading";
import { useActivityLink } from "./chat/activity-query";
import { ActivityPage } from "./chat/activity-inspector";
import { Conversation } from "./chat/conversation";
import { ScheduledTasks } from "./agents/scheduled-tasks";
import { Definitions } from "./agents/definition-detail";
import type { AgentView } from "../views";
import { Launch } from "./launch";
import { Button } from "./ui/button";
import { ActivityFeed } from "./runs/activity-feed";
import { RunDetail } from "./runs/run-detail";
import { CollectionPage } from "./workspace/collection-page";
import { TeamData } from "./workspace/team-data";
import { resolveScope, teamLink, scopedPath, teamNames } from "../lib/teams";
import { offersSchedules } from "../lib/schedules";
import { Navigation, type FinderMode } from "./navigation/navigation";
import { canChat, conversationChoices } from "../lib/directory";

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
  const params = useSearchParams();
  const [mode, find] = useState<FinderMode>();
  const catalog = useChatRead<Definition[]>(["directory"], "catalog?summary=1");
  const agents = catalog.data;
  const session = section === "s" ? selected : undefined;
  const activity = useActivityLink(session);
  const query = useTranscript(session, !activity.pending && !activity.direct);
  const direct = activity.direct && !query.data;
  const lead = direct ? activity.query.data?.rows[0] : undefined;
  const transcript = Array.isArray(query.data) ? query.data[0] : query.data;
  const target = section === "s" ? lead?.agentId ?? transcript?.agentId : selected;
  const current = ["s", "agents", "chat"].includes(section) ? agents?.find(agent => agent.id === target) : undefined;
  const detail = useChatRead<Definition[]>(["definition", selected], "catalog?agent=" + encodeURIComponent(selected ?? ""), {
    enabled: !!current && (section === "agents" || section === "chat"),
  });
  const agent = detail.data?.find(a => a.id === selected);
  const index = !selected && (section === "agents" || section === "chat");
  useEffect(() => {
    if (section === "runs" && !selected) router.replace("/activity?type=runs");
    if (index) find(section === "agents" ? "browse" : "chat");
  }, [section, selected, index, router]);
  if (!agents) return catalog.error
    ? <p role="alert">Couldn’t load the directory. <Button onClick={() => void catalog.refetch()}>Try again</Button></p>
    : <ChatLoading>{direct ? "Loading activity…" : "Opening dashboard…"}</ChatLoading>;
  const defs = agent ? agents.map(d => d.id === agent.id ? agent : d) : agents;
  const requested = params?.get("team") ?? "";
  const scopedPage = section === "workspace" || section === "schedules";
  const filter = params?.get("agent") || undefined;
  const standalone = section === "activity" && !requested && agents.find(a => a.id === filter && !a.groups?.length);
  const owner = scopedPage ? filter : standalone ? standalone.id : current?.id;
  const { team, solo, members, valid } = resolveScope(defs, requested, owner);
  const jobs = members.filter(d => !canChat(d) && !d.channelOnly);
  const chat = members.filter(canChat);
  const schedules = members.filter(offersSchedules);
  const start = <>
    {newRunHref ? <Button asChild variant="primary"><Link href={newRunHref}>{newRunLabel}</Link></Button>
      : jobs.length > 0 && <Launch defs={jobs} />}
    {!sessionBase && chat.length > 0 && <Button variant="primary" onClick={() => chat.length === 1 ? router.push(teamLink(team,"chats",{agent:chat[0].id})) : find("chat")}>
      <MessageSquarePlus size={16} aria-hidden /> New chat
    </Button>}
  </>;
  function page() {
    if (!section) return <ChatLoading>Opening dashboard…</ChatLoading>;
    if (!valid) return <p role="status">This destination is unavailable in this team.</p>;
    if (direct && session) {
      if (lead && !current) return <p role="status">Activity unavailable in this team.</p>;
      return <ActivityPage key={session} id={session} agent={current?.name} query={activity.query} />;
    }
    if (scopedPage && !team && !solo) {
      const scopes = [
        ...teamNames(defs).map(name => ({ name, href: scopedPath("/" + section, name) })),
        ...defs.filter(a => !a.groups?.length && (section === "workspace" ? a.resources?.length : offersSchedules(a)))
          .map(a => ({ name: a.name, href: scopedPath("/" + section, "", { agent: a.id }) })),
      ];
      return <section className="run-page">
        <h1>{section === "workspace" ? "Workspace" : "Schedules"}</h1>
        {scopes.length ? scopes.map(({name,href}) => <p key={href}><Link className="result-link" href={href}>{name}</Link></p>)
          : <p>No available {section === "workspace" ? "workspaces" : "schedules"}.</p>}
      </section>;
    }
    if (section === "workspace") return <TeamData key={team ? "team:"+team : "agent:"+solo?.id} team={team} members={members}
      tab={params?.get("tab") === "tables" ? "tables" : "files"} />;
    if (section === "runs" && selected) return <RunDetail key={selected} selected={selected} defs={members} team={team}
      views={views} streamActivity={streamActivity} newRunHref={newRunHref} sessionBase={sessionBase} />;
    if (section === "schedules") return <ScheduledTasks agents={schedules} team={team} />;
    if (section === "collections" && selected) return <CollectionPage agents={members} selected={selected} key={selected} />;
    if ((section === "agents" || section === "chat") && selected && !agent) {
      return current && detail.isPending ? <ChatLoading>Opening…</ChatLoading> : <p role="status">Destination unavailable.</p>;
    }
    if (section === "agents" && agent) return <Definitions defs={defs} team={team || undefined} selected={selected}
      action={canChat(agent) ? <Button variant="primary" asChild><Link href={teamLink(team,"chats",{agent:agent.id})}><MessageSquarePlus size={16} aria-hidden /> New chat</Link></Button>
        : agent.channelOnly ? <Button asChild><Link href={scopedPath("/activity",team,{type:"chats",agent:agent.id})}>View chats</Link></Button> : <Launch defs={[agent]} />} />;
    if (selected && (section === "chat" || section === "s")) return <Conversation choices={conversationChoices(members, section)} query={query} team={team}
      id={section === "s" ? selected : undefined} initial={section === "chat" ? selected : undefined} title={title} views={views} />;
    return <ActivityFeed agents={defs} start={start} chooseAgent={sessionBase ? undefined : () => find("chat")} />;
  }
  return <Navigation agents={agents} team={team} title={title} section={section} selected={selected}
    solo={solo} mode={mode} find={next => { find(next); if (!next && index) router.replace("/activity"); }}>
    {page()}
  </Navigation>;
}
