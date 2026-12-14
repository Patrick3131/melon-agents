import type { Activity, Agent, Run } from "@melon/agent-contract";
import { installations } from "../installation";
import { events, readRun, sql } from "../store";

export function canResume(run: Run, agent?: Agent) {
  return (run.status === "failed" || run.status === "cancelled") &&
    Boolean(run.workflowId) && run.done > 0 && !!agent?.coordinate && !!agent.itemKey &&
    agent.definition.id === run.agentId && agent.definition.version === run.version;
}

// The original dashboard forked the first continuation. Keep both records
// intact and expose them as one history under the original bookmark. New
// resumes update the same run in place and never create a link.
export async function resolveRun(id: string) {
  const [link] = await sql(`SELECT source,continuation,r.created FROM melon_resumptions
    JOIN melon_runs r ON r.id=source WHERE source=$1 OR continuation=$1`, [id]);
  const run = await readRun(link ? String(link.continuation) : id);
  if (!run) return;
  const roots = installations.find(entry => entry.agent.definition.id === run.agentId)?.legacyActivityRoots;
  const legacyRoot = roots && Object.hasOwn(roots, run.version) ? roots[run.version] : undefined;
  if (legacyRoot) {
    const [row] = await sql("SELECT COUNT(*) AS n FROM melon_activity WHERE run_id=$1 AND parent=$2",
      [run.id, legacyRoot]);
    run.done += Number(row.n);
  }
  return { run, legacyRoot, originalId: link ? String(link.source) : id, createdAt: link ? String(link.created) : run.createdAt };
}

type History = NonNullable<Awaited<ReturnType<typeof resolveRun>>>;

export async function historyEvents({ run, originalId, legacyRoot }: History, since = "") {
  const read = async (id: string) => {
    const rows = await events(id, since);
    if (legacyRoot) for (const row of rows) if (row.parent === legacyRoot) row.parent = "run";
    return rows;
  };
  const latest = await read(run.id);
  if (run.id === originalId || since > run.createdAt) return latest;
  const earlier = await read(originalId);
  const known = new Set(earlier.map(e => e.id));
  const resumed: Activity = { id: "resume-" + run.id, title: "Run resumed",
    time: run.createdAt, data: { kind: "resume" } };
  const subsequent = latest.flatMap(e => {
    if (!known.has(e.id)) return [e];
    // The continuation inherited these records. Repeated observations, on
    // the other hand, are distinct even if both attempts numbered them 1.
    if (e.parent === "run" || e.id === "run" || e.id === e.parent + "/start" ||
        (!e.parent && e.id.startsWith("discovery-"))) return [];
    return [{ ...e, id: "continued/" + e.id }];
  });
  return [...earlier, resumed, ...subsequent];
}
