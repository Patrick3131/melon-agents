import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { InspectedConversation, Run } from "@melon/agent-contract";
import type { Transcript } from "./chat-queries";

// Eve owns the stream. Browser queries only see authorized snapshots.
export function useConversationEvents(id: string | undefined, agent: string, inspection?: InspectedConversation, active?: Run) {
  const client = useQueryClient();
  const [disconnected, disconnect] = useState(false);
  const mode = inspection ? "chat" : active?.conversationId ? "activity" : undefined;
  useEffect(() => {
    if (!id || !mode) return;
    let closed = false;
    let stream: EventSource;
    let retry: ReturnType<typeof setTimeout>;
    let fallback: ReturnType<typeof setInterval> | undefined;
    let reading = false, pending = false;
    const chat = ["conversation", id];
    const activity = ["activity", id];
    // One trailing read catches events arriving during a slow projection.
    async function changed() {
      pending = true;
      if (reading || closed) return;
      reading = true;
      while (pending && !closed) {
        pending = false;
        const keys = mode === "chat" ? [chat, activity] : [activity];
        await Promise.all(keys.map(queryKey => client.invalidateQueries({ queryKey })));
      }
      reading = false;
    }
    function connect() {
      if (closed) return;
      stream = new EventSource("/api/conversations/" + encodeURIComponent(id!) +
        (mode === "chat" ? "?events=1" : "?activity=1&events=1"));
      stream.onerror = () => {
        if (closed) return;
        disconnect(true);
        fallback ??= setInterval(() => { if (!document.hidden) void changed(); }, 5000);
        if (stream.readyState === EventSource.CLOSED) retry = setTimeout(connect, 5000);
      };
      stream.onmessage = event => {
        if (closed) return;
        if (event.data === "connected") {
          const snapshot = client.getQueryData<Transcript>(chat);
          const current = mode === "chat" && snapshot && !Array.isArray(snapshot) && String(snapshot.position) === event.lastEventId;
          if (!current) void changed();
          disconnect(false);
          clearInterval(fallback);
          fallback = undefined;
          return;
        }
        if (event.data === "settled") {
          void client.invalidateQueries({ queryKey: ["chats", agent] });
          void client.invalidateQueries({ queryKey: ["activity-page"] });
          for (const key of ["results", "status", "schedules"])
            void client.invalidateQueries({ queryKey: [key, agent] });
        }
        void changed();
      };
    }
    // Skip connections discarded by an immediate route change or Strict Mode replay.
    const start = setTimeout(connect, 0);
    return () => {
      closed = true;
      clearTimeout(start);
      clearTimeout(retry);
      clearInterval(fallback);
      stream?.close();
    };
  }, [agent, client, id, mode]);
  return disconnected;
}
