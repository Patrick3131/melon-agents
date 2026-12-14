import { sessions } from "eve/server";
import { call, calls, children, emptySessionView, foldEvents, session, type SessionView } from "eve/events";
import { role, type Packet } from "../../contracts";
import { mergePackets, recordedResearch, toolsFor } from "./research";

// Follow Eve's recorded parent-child edges only. The coordinator never supplies
// a session ID, a source record or a provider name for the evidence panel.
export async function researchSections(root: SessionView, rootId: string, turnId: string, signal: AbortSignal) {
  const assignments = calls(root, { kind: "agent", turnId });
  if (!assignments.length) return [];
  const sections: Packet[] = [];
  for (const child of children(root)) {
    const first = child.callId && call(root, child.callId);
    if (!first) continue;
    const current = assignments.find(c => c.callId === first.callId || (c.taskId && c.taskId === first.taskId));
    if (!current) continue;
    const kind = role.safeParse(child.name.split("__").at(-1)?.replace(/_research$/, ""));
    if (!kind.success) continue;
    const target = String((current.input as { message?: string })?.message ?? "").slice(0, 160);
    const base = { role: kind.data, target, sources: [], gaps: [] };
    try {
      let view = emptySessionView();
      for await (const event of sessions.attach(child.sessionId).stream({ follow: false, signal })) {
        view = foldEvents(view, [event]);
      }
      if (session(view).parent?.sessionId !== rootId) continue;
      const data = mergePackets(base, recordedResearch(view, toolsFor(kind.data)));
      if (data.sources.length || data.gaps.length)
        sections.push(data);
    } catch {
      signal.throwIfAborted();
      sections.push({ ...base, gaps: ["Research history unavailable."] });
    }
  }
  return sections;
}
