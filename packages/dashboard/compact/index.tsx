"use client";

import { createContext, useContext, useMemo, useRef, useState } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  History,
  MessagesSquare,
  Plus,
  X,
} from "lucide-react";
import remarkGfm from "remark-gfm";
import ReactMarkdown from "react-markdown";
import { ToolRow, type ToolActivity } from "./tool-activity";
import s from "./compact-chat.module.css";

type Context = { id: string; label: string; section?: string };
type LinkLabel = (href: string) => string | undefined;
const LinkLabels = createContext<LinkLabel | undefined>(undefined);
const plugins = [remarkGfm];
type Config = {
  linkLabel?: LinkLabel;
  endpoint: string;
  studio: string;
  agent: string;
  name: string;
  context?: Context;
  active: boolean;
};
type Row = { id: string; subject?: string; createdAt: string };
type Chat = { busy: boolean; messages: { author: string; text: string; tool?: ToolActivity }[] };

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "Chat access required."
        : "Chat unavailable.",
    );
  return response.json();
}

export function CompactChat(props: Config) {
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { retry: 1, gcTime: 0 } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <LinkLabels.Provider value={props.linkLabel}>
        <Panel {...props} />
      </LinkLabels.Provider>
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
  const label = useContext(LinkLabels);
  return (
    <ReactMarkdown
      remarkPlugins={plugins}
      skipHtml
      components={{
        a: ({ href, children }) => {
          if (!href) return <span>{children}</span>;
          const title = children === href ? label?.(href) : undefined;
          return (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {title ?? children}
              {title && <ExternalLink size={13} aria-hidden />}
            </a>
          );
        },
        table: ({ children }) => (
          <div className={s.table}><table>{children}</table></div>
        ),
        img: ({ alt }) => <span>{alt}</span>,
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

function ToolPart({ args }: ToolCallMessagePartProps<ToolActivity>) {
  return <ToolRow tool={args} />;
}

function Answer() {
  return (
    <MessagePrimitive.Root className={s.answer}>
      <MessagePrimitive.Parts components={{ Text: ReplyText, tools: { Fallback: ToolPart } }} />
      <ActionBarPrimitive.Root hideWhenRunning className={s.actions}>
        <ActionBarPrimitive.Copy aria-label="Copy response" title="Copy response">
          <Copy size={14} aria-hidden />
          <Check size={14} aria-hidden />
        </ActionBarPrimitive.Copy>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}

function Panel({
  endpoint,
  studio,
  agent,
  name,
  context: initial,
  active,
}: Config) {
  const [id, select] = useState<string>();
  const [history, showHistory] = useState(false);
  const [context, setContext] = useState(initial);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const retry = useRef<{ text: string; key: string } | undefined>(undefined);
  const home = studio + "/chat/" + encodeURIComponent(agent);
  const list = useQuery({
    queryKey: [endpoint, "list"],
    enabled: active && history,
    queryFn: ({ signal }) => read<Row[]>(endpoint, signal),
  });
  const rows = list.data;
  const url = id ? endpoint + "?id=" + encodeURIComponent(id) : endpoint;
  const query = useQuery({
    queryKey: [endpoint, id],
    enabled: active && !!id && !history,
    queryFn: ({ signal }) => read<Chat>(url, signal),
    refetchInterval: (q) =>
      q.state.error ? false : q.state.data?.busy || q.state.data?.messages.at(-1)?.author === "operator" ? 1400 : 20000,
  });
  const chat = query.error ? undefined : query.data;
  const busy = pending || !!chat?.busy;
  const messages = useMemo<ThreadMessageLike[]>(
    () =>
      (chat?.messages ?? []).map((m, i) => ({
        id: id + "-" + i,
        role: m.author === "agent" ? "assistant" : "user",
        content:
          m.tool ? [{
            type: "tool-call" as const,
            toolCallId: id + "-tool-" + i,
            toolName: m.tool.name,
            args: m.tool,
            result: ["completed", "failed", "cancelled", "rejected"].includes(m.tool.state)
              ? m.tool.summary ?? m.tool.state : undefined,
            isError: m.tool.state === "failed",
          }] : m.author === "operator" && i === 0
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
    isDisabled: busy || (!!id && !chat),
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
        const response = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(retry.current),
        });
        if (!response.ok) {
          if (response.status === 403) {
            setFailure("Chat access required.");
            runtime.thread.composer.setText(part.text);
            return;
          }
          throw new Error("Send failed");
        }
        const result: { id: string } = await response.json();
        retry.current = undefined;
        setContext(undefined);
        if (!id) select(result.id);
        else await query.refetch();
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
  return (
    <div className={s.panel}>
      <nav aria-label="Chat controls">
        <button
          type="button"
          disabled={pending}
          onClick={() => open(undefined, initial)}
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
          href={id ? studio + "/s/" + encodeURIComponent(id) : home}
        >
          Open in Studio
          <ExternalLink size={14} />
        </a>
      </nav>
      <div hidden={!history} className={s.history}>
        <h2>Recent chats</h2>
        {list.error ? (
          <button onClick={() => void list.refetch()}>
            {list.error.message} Retry
          </button>
        ) : !rows ? (
          "Loading…"
        ) : !rows.length ? (
          "No chats yet."
        ) : (
          rows.map((r) => (
            <button
              key={r.id}
              aria-current={id === r.id}
              onClick={() => (id === r.id ? showHistory(false) : open(r.id))}
            >
              <strong>
                {r.subject?.replace(
                  /\s+Record ID: [a-f0-9-]{36}(?:\s+Section: [a-z-]+)?$/i,
                  "",
                ) || name}
              </strong>
              <small>
                {new Date(r.createdAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </small>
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
                  {query.error?.message ?? "Chat unavailable."} Retry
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
              {failure || (pending ? "Sending…" : busy ? "Working…" : "")}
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
    </div>
  );
}
