"use client";
import { useState } from "react";
import { ArrowUp } from "lucide-react";
import { Shimmer } from "./ui/shimmer";

export function ChatComposer({ name, status, error, send }: {
  name: string;
  status: string;
  error?: string;
  send: (text: string) => Promise<void>;
}) {
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  return <form className="chat-composer" onSubmit={async event => {
    event.preventDefault();
    const text = message.trim();
    if (!text || status !== "idle") return;
    setFailure("");
    try {
      await send(text);
      setMessage(current => current.trim() === text ? "" : current);
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : "Message failed");
    }
  }}>
    <textarea aria-label={"Message " + name} placeholder={"Message " + name + "…"} value={message}
      onChange={event => setMessage(event.target.value)} onKeyDown={event => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}/>
    <div className="chat-sendline">
      <span>{status === "busy" ? <Shimmer className="chat-shimmer">{name} is working…</Shimmer>
        : status !== "idle" ? "Connecting…" : "Shift + Enter for a new line"}</span>
      <button className="chat-send" disabled={!message.trim() || status !== "idle"}>Send <ArrowUp size={15}/></button>
    </div>
    {(failure || error) && <p role="alert">{failure || error}</p>}
  </form>;
}
