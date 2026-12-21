"use client";

import {
  createContext,
  useContext,
  useMemo,
  useLayoutEffect,
  useRef,
} from "react";
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { Check, Copy, ExternalLink } from "lucide-react";
import remarkGfm from "remark-gfm";
import ReactMarkdown from "react-markdown";
import { ToolRow, type ToolActivity } from "./tool-activity";
import s from "./compact-chat.module.css";

type LinkLabel = (href: string) => string | undefined;
const LinkLabels = createContext<LinkLabel | undefined>(undefined);
const plugins = [remarkGfm];
export type Chat = {
  busy: boolean;
  messages: { author: string; text: string; tool?: ToolActivity }[];
};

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
          <div className={s.table}>
            <table>{children}</table>
          </div>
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
      <MessagePrimitive.Parts
        components={{ Text: ReplyText, tools: { Fallback: ToolPart } }}
      />
      <ActionBarPrimitive.Root hideWhenRunning className={s.actions}>
        <ActionBarPrimitive.Copy
          aria-label="Copy response"
          title="Copy response"
        >
          <Copy size={14} aria-hidden />
          <Check size={14} aria-hidden />
        </ActionBarPrimitive.Copy>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}

export default function Transcript({
  chat,
  id,
  linkLabel,
  position,
}: {
  chat: Chat;
  id: string;
  linkLabel?: LinkLabel;
  position: { top?: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.scrollTop = position.top ?? node.scrollHeight;
    return () => {
      position.top =
        node.scrollHeight - node.clientHeight - node.scrollTop < 30
          ? undefined
          : node.scrollTop;
    };
  }, [position]);
  const messages = useMemo<ThreadMessageLike[]>(
    () =>
      (chat?.messages ?? []).map((m, i) => ({
        id: id + "-" + i,
        role: m.author === "agent" ? "assistant" : "user",
        content: m.tool
          ? [
              {
                type: "tool-call" as const,
                toolCallId: id + "-tool-" + i,
                toolName: m.tool.name,
                args: m.tool,
                result: [
                  "completed",
                  "failed",
                  "cancelled",
                  "rejected",
                ].includes(m.tool.state)
                  ? (m.tool.summary ?? m.tool.state)
                  : undefined,
                isError: m.tool.state === "failed",
              },
            ]
          : m.author === "operator" && i === 0
            ? m.text.replace(
                /\n\nRecord ID: [a-f0-9-]{28}([a-f0-9]{8})(?:\nSection: ([a-z -]+))?$/i,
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

    isRunning: chat.busy,
    isDisabled: true,
    onNew: async () => {},
  });
  return (
    <LinkLabels.Provider value={linkLabel}>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className={s.thread}>
          <ThreadPrimitive.Viewport
            className={s.scroll}
            ref={ref}
            autoScroll={position.top === undefined}
          >
            <ThreadPrimitive.Messages
              components={{ UserMessage: User, AssistantMessage: Answer }}
            />
            <p role="status">{chat.busy ? "Working…" : ""}</p>
          </ThreadPrimitive.Viewport>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </LinkLabels.Provider>
  );
}
