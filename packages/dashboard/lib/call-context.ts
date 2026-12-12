import { calls, deliveries, parts, type CallObservation, type SessionView } from "eve/events";
import { redact, type Json } from "@melon/agent-contract";

export interface ContextEntry { role: string; text: string; time: string }

export function callContext(view: SessionView, target: CallObservation) {
  const cutoff = target.endedAt;
  const entries: ContextEntry[] = [];
  function add(time: string | undefined, role: string, value: unknown) {
    if (!cutoff || !time || time > cutoff || value === undefined) return;
    const safe = redact(value as Json);
    const text = typeof safe === "string" ? safe : JSON.stringify(safe, null, 2);
    entries.push({ role, time, text: text.length > 2000 ? text.slice(0, 2000) + "…" : text });
  }
  for (const message of deliveries(view)) {
    if (!message.turnId) continue;
    for (const part of message.parts ?? []) {
      add(message.startedAt, "Message", part.kind === "text" ? part.text : part.filename);
    }
  }
  for (const part of parts(view, { kind: "text" })) add(part.endedAt, "Assistant", part.value);
  for (const call of calls(view)) {
    if (call.hidden) continue;
    add(call.startedAt, call.name + " · input", call.input);
    add(call.endedAt, call.name + " · result", call.output ?? call.error?.message);
  }
  return entries.sort((a,b) => a.time.localeCompare(b.time)).slice(-40);
}
