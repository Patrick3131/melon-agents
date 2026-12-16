"use client";
import { ChatLoading } from "./chat-loading";
import { type ReactNode, useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

export function ChatComposer({
  name,
  status,
  error,
  send,
  stop,
  placeholder,
  queue = false,
  steering = false,
  draftKey,
  hint,
}: {
  name: string;
  status: string;
  error?: string;
  stop?: () => Promise<unknown>;
  placeholder?: string;
  queue?: boolean;
  steering?: boolean;
  draftKey?: string;
  hint?: ReactNode;
  send: (text: string, steer?: boolean) => Promise<void>;
}) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (draftKey) setMessage(sessionStorage.getItem(draftKey) ?? "");
  }, [draftKey]);
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const canSend =
    !pending && (status === "idle" || (queue && status === "busy"));
  return (
    <form
      className="chat-composer"
      onSubmit={async (event) => {
        event.preventDefault();
        const text = message.trim();
        if (!text || !canSend) return;
        setFailure("");
        try {
          setPending(true);
          await send(
            text,
            (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
              "value",
            ) === "steer",
          );
          if (draftKey && sessionStorage.getItem(draftKey)?.trim() === text)
            sessionStorage.removeItem(draftKey);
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
      <textarea
        aria-label={"Message " + name}
        placeholder={placeholder ?? "Message " + name + "…"}
        value={message}
        onChange={(event) => {
          setMessage(event.target.value);
          if (draftKey) sessionStorage.setItem(draftKey, event.target.value);
        }}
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
          {pending ? <ChatLoading inline>Sending…</ChatLoading> : hint ?? (status === "busy" ? (
            <ChatLoading inline>Working…</ChatLoading>
          ) : status !== "idle" ? (
            "Connecting…"
          ) : (
            "Shift + Enter for a new line"
          ))}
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
        {steering && (
          <button value="steer" disabled={!message.trim() || !canSend}>
            Steer
          </button>
        )}
      </div>
      {(failure || error) && <p role="alert">{failure || error}</p>}
    </form>
  );
}
