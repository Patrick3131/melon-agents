"use client";
import { FollowUps, followUp, type FollowUp } from "../../compact/follow-ups";
import { ChatLoading } from "./chat-loading";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { recordFromHash } from "../../lib/chat-navigation";
import { returnDraft, saveReturnDraft } from "../../lib/draft-return";
import { ArrowUp } from "lucide-react";

export function ChatComposer({
  name,
  status,
  error,
  send,
  stop,
  placeholder,
  queue = false,

  draftKey: baseKey,
  draft,
  draftAgent,
  acceptRecord,
  hint,
  starter,
}: {
  starter?: string;
  name: string;
  status: string;
  error?: string;
  stop?: () => Promise<unknown>;
  placeholder?: string;
  queue?: boolean;

  draftAgent?: string;
  draftKey?: string;
  draft?: { href: string; text: string };
  acceptRecord?: boolean;
  hint?: ReactNode;
  send: (text: string, steer?: boolean, key?: string) => Promise<void>;
}) {
  const [record, setRecord] = useState<string>();
  useEffect(() => {
    if (!acceptRecord) return;
    const sync = () => setRecord(recordFromHash(location.hash));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [acceptRecord]);
  const context = acceptRecord ? record : undefined;
  // Removing a record from a draft must leave the ordinary chat draft untouched.
  const [draftRecord, keepDraft] = useState<string>();
  useEffect(() => { if (context) keepDraft(context); }, [context]);
  const thread = context ?? draftRecord ?? draft?.href;
  const draftKey = thread && baseKey ? baseKey + ":" + thread : baseKey;
  const field = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState("");
  function edit(value: string) {
    setMessage(value);
    if (draftKey) {
      if (!value.trim() && returnDraft()?.key === draftKey) saveReturnDraft(null);
      sessionStorage.setItem(draftKey, value);
      if (draftAgent && value.trim()) {
        const href = location.pathname.startsWith("/teams/")
          ? location.pathname + location.search + (context ? location.hash : "")
          : draft?.href ?? location.pathname;
        saveReturnDraft({ href, agent: draftAgent, key: draftKey });
      }
    }
  }
  useEffect(() => {
    if (draftKey) setMessage(sessionStorage.getItem(draftKey) ?? draft?.text ?? "");
  }, [draftKey, draft?.text]);
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const [items, change] = useState<FollowUp[]>([]);
  const canSend =
    !pending && (status === "idle" || (queue && status === "busy"));
  return (
    <>
    <form
      className="chat-composer"
      onSubmit={async (event) => {
        event.preventDefault();
        const text = message.trim();
        if (!text || !canSend) return;
        setFailure("");
        try {
          setPending(true);
          const body = context ? text + "\n\nRecord ID: " + context : text;
          if (queue && (status === "busy" || items.length))
            change([...items, followUp(body)]);
          else await send(body);
          if (draftKey && sessionStorage.getItem(draftKey)?.trim() === text) {
            if (returnDraft()?.key === draftKey) saveReturnDraft(null);
            sessionStorage.removeItem(draftKey);
          }
          if (!context) keepDraft(undefined);
          setMessage((current) => (current.trim() === text ? "" : current));
        } catch (reason) {
          setFailure(
            reason instanceof Error ? reason.message : "Message failed",
          );
        } finally {
          setPending(false);
        }
      }}
    >
      {context && (
        <small style={{ overflowWrap: "anywhere" }}>
          <span title={context}>Record …{context.slice(-8)}</span> ·{" "}
          <a className="result-link" href="#conversation">
            Remove
          </a>
        </small>
      )}
      {queue && (
        <FollowUps
          items={items}
          busy={status === "busy"}
          blocked={!canSend}
          change={change}
          deliver={async (item, steer) => {
            setPending(true);
            try {
              await send(item.text, steer, item.key);
            } finally {
              setPending(false);
            }
          }}
        />
      )}
      <textarea
        ref={field}
        aria-label={"Message " + name}
        placeholder={
          context
            ? "Ask about this record or describe an edit…"
            : (placeholder ?? "Message " + name + "…")
        }
        value={message}
        onChange={event => edit(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="chat-sendline">
        <span>
          {pending ? (
            <ChatLoading inline>Sending…</ChatLoading>
          ) : (
            (hint ??
            (status === "busy" ? (
              <ChatLoading inline>Working…</ChatLoading>
            ) : status !== "idle" ? (
              "Connecting…"
            ) : (
              "Shift + Enter for a new line"
            )))
          )}
        </span>
        {stop && (
          <button
            type="button"
            className="chat-send"
            onClick={() =>
              void stop().catch(() => setFailure("Could not stop this turn."))
            }
          >
            Stop
          </button>
        )}
        <button className="chat-send" disabled={!message.trim() || !canSend}>
          {queue && status === "busy" ? "Queue" : "Send"} <ArrowUp size={15} />
        </button>
      </div>
      {(failure || error) && <p role="alert">{failure || error}</p>}
    </form>
    {starter && !thread && !message.trim() && !pending &&
      <button className="chat-starter" type="button" onClick={() => {
        edit(starter);
        field.current?.focus();
      }}>
        <strong>Try an example</strong>
        <span>{starter}</span>
      </button>}
    </>
  );
}
