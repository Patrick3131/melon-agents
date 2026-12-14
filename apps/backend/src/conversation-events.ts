import { sessions } from "eve/server";
import { children, position, type SessionView } from "eve/events";

// External chats keep their raw Eve events on the server. Send only change
// notifications so both views keep using the same redacted projections.
export function conversationEvents(id: string, view: SessionView, request: Request) {
  const close = new AbortController();
  const signal = AbortSignal.any([close.signal, request.signal]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const following = new Set<string>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const write = (value: string) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(value + "\n\n"));
      };
      const change = () => {
        if (timer || signal.aborted) return;
        timer = setTimeout(() => {
          timer = undefined;
          write("data: changed");
        }, 1200);
      };
      const heartbeat = setInterval(() => write(": keep-alive"), 15000);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        clearInterval(heartbeat);
      }, { once: true });
      function child(key: string) {
        if (following.has(key) || following.size >= 32) return;
        following.add(key);
        void follow(key, -1).catch(() => {
          // A child can expire before its parent. The root still reports settlement.
          following.delete(key);
        });
      }
      async function follow(key: string, startIndex: number) {
        for await (const event of sessions.attach(key).stream({ startIndex, signal, follow: true })) {
          if (key === id && (event.type === "child.opened" || event.type === "child.sent"))
            child(event.data.sessionId);
          if (/^(turn|run|call|task|delivery|child)\./.test(event.type)) change();
        }
      }
      write("data: connected");
      for (const entry of children(view)) child(entry.sessionId);
      void follow(id, position(view)).catch(() => {}).finally(() => {
        if (!signal.aborted) controller.close();
        close.abort();
      });
    },
    cancel() { close.abort(); },
  });
  return new Response(body, { headers: {
    "content-type": "text/event-stream",
    "cache-control": "private, no-store, no-transform",
    "x-accel-buffering": "no",
  } });
}
