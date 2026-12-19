"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import {
  ArrowUp,
  ExternalLink,
  History,
  MessagesSquare,
  Plus,
  X,
} from "lucide-react";
import { createChatClient, useChatRead, useTranscript } from "./chat-queries";
import { useConversationEvents } from "./use-conversation-events";
import { launchContext, chatTitle } from "../../lib/chat-navigation";
import { stamp, type RunSummary } from "../../lib/history";
import { api } from "../../lib/api";
import { Markdown } from "../markdown";
import s from "./compact-chat.module.css";

type Config = { parent: string; agent: string; operator: string };
type Context = ReturnType<typeof launchContext>;

export function CompactChat(config: Config) {
  const [client] = useState(createChatClient);
  const [launch, setLaunch] = useState<{ context?: Context }>();
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.origin !== config.parent ||
        event.source !== window.parent ||
        event.data?.type !== "melon-chat-context" ||
        event.data.operator !== config.operator
      )
        return;
      setLaunch({ context: launchContext(event.data) });
      window.parent.postMessage({ type: "melon-chat-ready" }, config.parent);
    };
    window.addEventListener("message", receive);
    window.parent.postMessage(
      { type: "melon-chat-context-request" },
      config.parent,
    );
    return () => window.removeEventListener("message", receive);
  }, [config.parent, config.operator]);
  if (!launch)
    return <p role="status">Open chat from the connected workspace.</p>;
  return (
    <QueryClientProvider client={client}>
      <Panel {...config} launch={launch} />
    </QueryClientProvider>
  );
}

function User() {
  return (
    <MessagePrimitive.Root className={s.user}>
      <MessagePrimitive.Parts />
    </MessagePrimitive.Root>
  );
}
function ReplyText({ text }: { text: string }) {
  return <Markdown text={text} external />;
}

function Answer() {
  return (
    <MessagePrimitive.Root className={s.answer}>
      <MessagePrimitive.Parts components={{ Text: ReplyText }} />
    </MessagePrimitive.Root>
  );
}

function Panel({
  parent,
  agent,
  launch,
}: Config & { launch: { context?: Context } }) {
  const client = useQueryClient();
  const [id, select] = useState<string>();
  const [history, showHistory] = useState(false);
  const [context, setContext] = useState(launch.context);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const retry = useRef<{ text: string; key: string } | undefined>(undefined);
  const name =
    agent.charAt(0).toUpperCase() + agent.slice(1).replaceAll("-", " ");
  const home = "/chat/" + agent;
  const list = useChatRead<RunSummary[]>(
    ["chats", agent],
    "conversations?agent=" + agent,
    { enabled: history, staleTime: 0 },
  );
  const rows = list.data?.filter(
    (r) =>
      r.agentId === agent &&
      r.source === "Dashboard" &&
      r.conversationId &&
      !r.scheduled,
  );
  const query = useTranscript(id);
  const chat =
    !Array.isArray(query.data) &&
    query.data?.agentId === agent &&
    query.data.source === "Dashboard"
      ? query.data
      : undefined;
  const disconnected = useConversationEvents(id, agent, chat);
  const busy = pending || !!chat?.busy;
  const messages = useMemo<ThreadMessageLike[]>(
    () =>
      (chat?.messages ?? []).map((m, i) => ({
        id: id + "-" + i,
        role: m.author === "agent" ? "assistant" : "user",
        content:
          m.author === "operator" && i === 0
            ? m.text.replace(
                /\n\nRecord ID: [a-f0-9-]{28}([a-f0-9]{8})(?:\nSection: ([a-z-]+))?$/i,
                (_, suffix, section) =>
                  "\nRecord …" + suffix + (section ? " · " + section : ""),
              )
            : m.text,
      })),
    [chat, id],
  );

  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message) => message,
    isRunning: busy,
    isDisabled: busy || (!!id && (!chat || !!chat.readOnly)),
    onNew: async (message) => {
      const part = message.content[0];
      if (part?.type !== "text" || !part.text.trim() || busy) return;
      const text =
        part.text.trim() +
        (!id && context
          ? "\n\nRecord ID: " +
            context.id +
            (context.section ? "\nSection: " + context.section : "")
          : "");
      if (retry.current?.text !== text)
        retry.current = { text, key: crypto.randomUUID() };
      setFailure("");
      setPending(true);
      try {
        const path = id
          ? "/" + encodeURIComponent(id) + "?action=send"
          : "?agent=" + agent;
        const result = await api<{ id: string }>("conversations" + path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-melon-workbench": "dashboard",
          },
          body: JSON.stringify(retry.current),
        });
        retry.current = undefined;
        setContext(undefined);
        if (!id) select(result.id);
        else await query.refetch();
        void client.invalidateQueries({ queryKey: ["chats", agent] });
      } catch {
        setFailure("Delivery uncertain. Check history or retry this message.");
        runtime.thread.composer.setText(part.text);
      } finally {
        setPending(false);
      }
    },
  });
  function open(next?: string, record?: Context) {
    if (pending) return;
    runtime.thread.composer.setText("");
    retry.current = undefined;
    setFailure("");
    setContext(record);
    select(next);
    showHistory(false);
  }
  useEffect(() => {
    open(undefined, launch.context);
  }, [launch]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape")
        window.parent.postMessage({ type: "melon-chat-close" }, parent);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [parent]);
  return (
    <main className={s.panel}>
      <nav>
        <button
          disabled={pending}
          onClick={() =>
            window.parent.postMessage(
              { type: "melon-chat-context-request" },
              parent,
            )
          }
        >
          <Plus size={16} />
          New chat
        </button>
        <button
          disabled={pending}
          aria-pressed={history}
          onClick={() => showHistory(!history)}
        >
          <History size={16} />
          {history ? "Back" : "History"}
        </button>
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={id ? "/s/" + encodeURIComponent(id) : home}
        >
          Open in Studio
          <ExternalLink size={14} />
        </a>
      </nav>
      <div hidden={!history} className={s.history}>
        <h2>Recent chats</h2>
        {list.error ? (
          <button onClick={() => void list.refetch()}>
            Retry loading history
          </button>
        ) : !rows ? (
          "Loading…"
        ) : !rows.length ? (
          "No chats yet."
        ) : (
          rows.map((r) => (
            <button
              key={r.conversationId}
              aria-current={id === r.conversationId}
              onClick={() =>
                id === r.conversationId
                  ? showHistory(false)
                  : open(r.conversationId)
              }
            >
              <strong>{chatTitle(r.subject || r.label || name)}</strong>
              <small>{stamp(r.createdAt)}</small>
            </button>
          ))
        )}
      </div>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className={s.thread} hidden={history}>
          <ThreadPrimitive.Viewport className={s.scroll}>
            {id && !chat ? (
              query.isFetching ? (
                "Opening chat…"
              ) : (
                <button onClick={() => void query.refetch()}>
                  Chat unavailable. Retry
                </button>
              )
            ) : !id && !pending ? (
              <div className={s.empty}>
                <MessagesSquare size={25} />
                <h2>Ask {name}</h2>
                <p>
                  {context
                    ? "What would you like to know about this record?"
                    : "Start a conversation or continue one from history."}
                </p>
              </div>
            ) : null}
            <ThreadPrimitive.Messages
              components={{ UserMessage: User, AssistantMessage: Answer }}
            />
            <p role="status">
              {failure ||
                (pending
                  ? "Sending…"
                  : disconnected
                    ? "Reconnecting…"
                    : busy
                      ? "Working…"
                      : "")}
            </p>
          </ThreadPrimitive.Viewport>
          <ComposerPrimitive.Root className={s.composer}>
            {context && (
              <button
                type="button"
                disabled={pending}
                aria-label={"Remove " + context.label}
                onClick={() => setContext(undefined)}
              >
                <span>
                  {context.label}
                  {context.section && " · " + context.section}
                </span>
                <X size={14} />
              </button>
            )}
            <div>
              <ComposerPrimitive.Input
                aria-label="Message"
                placeholder={"Message " + name + "…"}
                maxLength={7900}
                rows={1}
              />
              <ComposerPrimitive.Send aria-label="Send message">
                <ArrowUp size={18} />
              </ComposerPrimitive.Send>
            </div>
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </main>
  );
}
