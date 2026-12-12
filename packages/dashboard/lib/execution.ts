import type { Activity, ExecutionActor } from "@melon/agent-contract";
import { data, groupActivity, totals, type Entry } from "./activity";

export interface ExecutionNode {
  id: string;
  label: string;
  role: Extract<ExecutionActor["role"], "lead" | "delegate" | "session">;
  objective?: string;
  parentId?: string;
  entries: Entry[];
  children: ExecutionNode[];
  usage: ReturnType<typeof totals>;
  inclusive: ReturnType<typeof totals>;
  status: string;
  elapsed: number;
}

export function projectExecution(items: Activity[], live: boolean) {
  const events = [...new Map(items.map((e) => [e.id, e])).values()].sort(
    (a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id),
  );
  const continuation = events.findLast(e => data(e).kind === "resume" || data(e).kind === "recovery");
  const nodes = new Map<string, ExecutionNode>();
  for (const group of groupActivity(events, live)) {
    const rows = group.rows;
    const records = rows.flatMap((r) => r.events);
    const actor = records
      .map((e) => data(e).actor)
      .find(
        (a) =>
          a &&
          typeof a === "object" &&
          "id" in a &&
          typeof a.id === "string" &&
          "label" in a &&
          typeof a.label === "string",
      ) as ExecutionActor | undefined;
    const id = group.id;
    const started = records.some((e) => data(e).kind === "model-start");
    // A work item, discovery receipt or run header is not a participant.
    // Older runs have no actor metadata, so keep sessions with model evidence.
    const role = actor?.role === "lead" || actor?.role === "delegate" || actor?.role === "session"
      ? actor.role
      : group.usage.steps || started ? "session" : undefined;
    if (!role) continue;
    const current = role === "lead" && continuation
      ? records.filter(e => e.time >= continuation.time) : records;
    const end = current.findLast(e => data(e).kind === "actor-end" ||
      (e.id === id && (e.parent === "run" || e.parent === "audit")));
    const failed = end
      ? data(end).status === "failed" || data(end).error
      : !live && current.some(e => data(e).kind === "model-error");
    const times = records.map((e) => Date.parse(e.time));
    nodes.set(id, {
      id,
      label: actor?.label ?? group.label,
      role,
      objective: actor?.objective ?? group.description,
      parentId: actor?.parentId,
      entries: rows,
      children: [],
      usage: group.usage,
      inclusive: group.usage,
      status: failed
        ? "failed"
        : end
          ? "completed"
          : live
            ? "running"
            : actor
              ? "incomplete"
              : rows.some((r) => r.status === "interrupted") ? "interrupted" : "completed",
      elapsed: Math.max(...times) - Math.min(...times),
    });
  }
  const roots: ExecutionNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId && nodes.get(node.parentId);
    const seen = new Set([node.id]);
    let cursor = parent;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      cursor = cursor.parentId && nodes.get(cursor.parentId);
    }
    if (parent && !cursor) parent.children.push(node);
    else roots.push(node);
  }
  function collect(n: ExecutionNode): Activity[] {
    const all = [...n.entries.flatMap((r) => r.events), ...n.children.flatMap(collect)];
    n.inclusive = totals(all);
    return all;
  }
  roots.forEach(collect);
  return {
    roots,
    continuation,
    agents: [...nodes.values()],
    usage: totals(events),
  };
}
