"use client";
import { useState } from "react";
import { ArrowUp } from "lucide-react";
import { Shimmer } from "../ui/shimmer";

export function ChatComposer({
  name,
  status,
  error,
  send,
  stop,
  placeholder,
  queue = false,
  steering = false,
}: {
  name: string;
  status: string;
  error?: string;
  stop?: () => Promise<unknown>;
  placeholder?: string;
  queue?: boolean;
  steering?: boolean;
  send: (text: string, steer?: boolean) => Promise<void>;
}) {
  const [message, setMessage] = useState("");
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
        onChange={(event) => setMessage(event.target.value)}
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
          {status === "busy" ? (
            <Shimmer className="chat-shimmer">{name} is working…</Shimmer>
          ) : status !== "idle" ? (
            "Connecting…"
          ) : (
            "Shift + Enter for a new line"
          )}
        </span>
        {status === "busy" && stop && (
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
        {steering && status === "busy" && (
          <button value="steer" disabled={!message.trim() || !canSend}>
            Steer
          </button>
        )}
      </div>
      {(failure || error) && <p role="alert">{failure || error}</p>}
    </form>
  );
}
