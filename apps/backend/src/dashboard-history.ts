import { sessions } from "eve/server";
import { conversationOf, type SessionStreamEvent } from "eve/client";
import { emptySessionView, foldEvents, position, type SessionView } from "eve/events";

type Entry = {
  view: SessionView;
  events?: SessionStreamEvent[];
  compactions: number;
  count: number;
  bytes: number;
  expires: number;
};

// Keep projections server-side only. Admission still runs for every request.
// Child sessions need a view, never the chat message tree.
export function historyReader(stream = (id: string, startIndex: number, signal: AbortSignal) =>
  sessions.attach(id).stream({ startIndex, signal, follow: false })) {
  const cache = new Map<string, Entry>();
  const pending = new Map<string, { controller: AbortController; users: number; read: Promise<Entry | undefined> }>();
  let bytes = 0;
  function drop(key: string) {
    bytes -= cache.get(key)?.bytes ?? 0;
    cache.delete(key);
  }

  async function update(key: string, id: string, root: boolean, signal: AbortSignal) {
    const now = Date.now();
    for (const [k, item] of cache) if (item.expires <= now) drop(k);
    const previous = cache.get(key);
    const cursor = previous ? position(previous.view) : 0;
    const delta: SessionStreamEvent[] = [];
    let size = previous?.bytes ?? 0;
    let compactions = previous?.compactions ?? 0;
    let found = false;
    // Overlap one durable line so deleted histories cannot look unchanged.
    for await (const event of stream(id, Math.max(0, cursor - 1), signal)) {
      signal.throwIfAborted();
      found = true;
      if ((event.meta?.position?.line ?? cursor) < cursor) continue;
      if (delta.length + (previous?.count ?? 0) >= 50000) throw new RangeError("History too large");
      if (event.type === "context.settled" && event.data.kind === "compaction" && event.data.outcome === "completed")
        compactions++;
      delta.push(event);
      size += Buffer.byteLength(JSON.stringify(event));
    }
    signal.throwIfAborted();
    drop(key);
    if (!found) return;
    const result = previous && !delta.length ? previous : {
      view: foldEvents(previous?.view ?? emptySessionView(), delta),
      events: root ? (previous?.events ?? []).concat(delta) : undefined,
      count: (previous?.count ?? 0) + delta.length, compactions, bytes: size, expires: 0,
    };
    result.expires = Date.now() + 120000;
    if (position(result.view) && size <= 32 * 1024 * 1024) {
      cache.set(key, result);
      bytes += size;
      while (cache.size > 64 || bytes > 64 * 1024 * 1024) drop(cache.keys().next().value!);
    }
    return result;
  }

  return async (id: string, signal: AbortSignal, root = true) => {
    signal.throwIfAborted();
    const key = (root ? "root:" : "child:") + id;
    let job = pending.get(key);
    if (!job || job.controller.signal.aborted) {
      const controller = new AbortController();
      const read = update(key, id, root, controller.signal).finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
      job = { controller, read, users: 0 };
      pending.set(key, job);
    }
    job.users++;
    const release = () => { if (--job.users === 0) job.controller.abort(); };
    signal.addEventListener("abort", release, { once: true });
    try {
      const entry = await job.read;
      signal.throwIfAborted();
      return entry;
    } finally {
      signal.removeEventListener("abort", release);
      if (!signal.aborted) release();
    }
  };
}

export const dashboardHistory = historyReader();
const messages = new WeakMap<Entry, ReturnType<typeof conversationOf>["messages"]>();
export function chatMessages(entry: Entry) {
  let value = messages.get(entry);
  if (!value) {
    value = conversationOf(entry.events!).messages;
    messages.set(entry, value);
  }
  return value;
}
