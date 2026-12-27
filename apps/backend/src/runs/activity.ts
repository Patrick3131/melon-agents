import type { ActivityPage, ActivitySummary, ChannelConversation, Definition, ScheduleRun } from "@melon/agent-contract";
import { z } from "zod";
import { storage } from "../config";
import { runSummaries, sql } from "../store";

// Page from the last visible row. A cursor never contains a session address,
// hidden record, or the number of skipped rows.
const position = z.tuple([z.string(), z.string(), z.string(), z.string()]);
type Position = z.infer<typeof position>;
export const activityQuery = z.strictObject({
  type: z.enum(["all", "runs", "chats"]).default("all"),
  agent: z.string().max(250).optional(),
  team: z.string().max(250).optional(),
  q: z.string().trim().max(250).default(""),
  status: z.enum(["all", "queued", "running", "completed", "failed", "cancelled",
    "waiting", "dispatched", "unavailable", "refused", "ignored"]).default("all"),
  size: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(2048).transform((value, ctx) => {
    try {
      return position.parse(JSON.parse(Buffer.from(value, "base64url").toString()));
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid cursor" });
      return z.NEVER;
    }
  }).optional(),
});
export type ActivityQuery = z.infer<typeof activityQuery>;
type Agent = Pick<Definition, "id" | "name" | "conversation" | "groups">;
export type Occurrence = Pick<ScheduleRun, "id" | "name" | "outcome" | "ranAt"> & { agent: string };
type Candidate = {
  id: string; agent: string; origin: "run" | "channel" | "schedule"; at: string;
  subject?: string; status?: ActivitySummary["status"]; conversation?: string;
  turn?: string; address?: string; session_id?: string; scheduled?: number;
};

export function inScope(query: ActivityQuery, agent: Agent) {
  return (!query.agent || agent.id === query.agent) && (!query.team || agent.groups?.includes(query.team));
}

function key(row: Candidate): Position {
  return [row.at, row.agent, row.origin, row.id];
}

function candidates(query: ActivityQuery, agents: Agent[], channels: boolean, schedules: Occurrence[]) {
  const values: string[] = [];
  function bind(value: string) {
    return "$" + values.push(value);
  }
  const ids = agents.map(agent => bind(agent.id)).join(",");
  const legacy = agents.flatMap(agent => {
    if (!agent.conversation) return [];
    const field = agent.conversation.field;
    const text = storage.postgres ? "(input::json ->> " + bind(field) + ")"
      : "json_extract(input, " + bind("$." + JSON.stringify(field)) + ")";
    return [{ id: bind(agent.id), text }];
  });
  const conversation = legacy.length
    ? 'coalesce("conversationId", CASE WHEN "agentId" IN (' + legacy.map(l => l.id) + ') THEN id END)'
    : '"conversationId"';
  // Before turn binding, conversational runs used their own ID and a
  // free-text input. Return just the opening subject, never the input object.
  const legacyTitle = legacy.length ? ', CASE WHEN "conversationId" IS NULL THEN (SELECT CASE ' +
    legacy.map(l => 'WHEN "agentId"=' + l.id + " THEN substr(" + l.text + ",1,100)").join(" ") +
    ' END FROM melon_runs old WHERE old.id=r.id) END' : "";
  const parts = [
    'SELECT r.id, "agentId" AS agent, \'run\' AS origin, "createdAt" AS at, ' +
      'coalesce(subject' + legacyTitle + ', "agentName") AS subject, status, ' + conversation +
      ' AS conversation, "turnId" AS turn, NULL AS address, NULL AS session_id, 0 AS scheduled ' +
      'FROM (' + runSummaries + ') r WHERE "agentId" IN (' + ids + ')',
  ];
  if (channels && query.type !== "runs") parts.push(
    "SELECT c.id,c.agent,'channel',c.updated,coalesce(c.subject,s.title),NULL,c.id,NULL,c.address,c.session_id," +
    "CASE WHEN s.title IS NULL THEN 0 ELSE 1 END FROM melon_channel_sessions c " +
    "LEFT JOIN melon_schedule_sessions s ON s.agent=c.agent AND s.conversation=c.id AND s.occurrence=" +
    "(SELECT min(occurrence) FROM melon_schedule_sessions WHERE agent=c.agent AND conversation=c.id) " +
    "WHERE c.agent IN (" + ids + ")",
  );
  if (schedules.length && query.type !== "chats") {
    // Import safe receipt summaries from the authorized schedule adapters as
    // a single parameter. Never read or parse private scheduler envelopes.
    const data = bind(JSON.stringify(schedules.map(run => ({
      id: run.id, agent: run.agent, name: run.name, outcome: run.outcome, stamp: new Date(run.ranAt).toISOString(),
    }))));
    const receipts = storage.postgres
      ? "jsonb_to_recordset(" + data + "::jsonb) AS job(id text,agent text,name text,outcome text,stamp text)"
      : "(SELECT value->>'id' AS id,value->>'agent' AS agent,value->>'name' AS name," +
        "value->>'outcome' AS outcome,value->>'stamp' AS stamp FROM json_each(" + data + ")) job";
    parts.push(
      "SELECT job.id,job.agent,'schedule',job.stamp,coalesce(s.title,job.name)," +
      "CASE WHEN s.delivery LIKE 'skipped:%' THEN 'failed' ELSE job.outcome END," +
      "s.conversation,NULL,c.address,c.session_id,1 FROM " + receipts +
      " LEFT JOIN melon_schedule_sessions s ON s.agent=job.agent AND s.occurrence=job.id" +
      " LEFT JOIN melon_channel_sessions c ON c.agent=s.agent AND c.id=s.conversation" +
      " WHERE job.agent IN (" + ids + ") AND (s.conversation IS NULL OR c.id IS NOT NULL)",
    );
  }
  const filters = [];
  if (query.type === "chats") filters.push("conversation IS NOT NULL");
  if (query.status !== "all") filters.push("status=" + bind(query.status));
  if (query.q) {
    const term = query.q.toLowerCase().replace(/[!%_]/g, "!$&");
    const names = agents.filter(a => a.name.toLowerCase().includes(query.q.toLowerCase()));
    filters.push("(lower(coalesce(subject,'') || ' ' || id) LIKE " + bind("%" + term + "%") + " ESCAPE '!'" +
      (names.length ? " OR agent IN (" + names.map(a => bind(a.id)).join(",") + ")" : "") + ")");
  }
  const order = "at DESC,agent DESC,origin DESC,id DESC";
  const group = query.type === "runs" ? "origin,id" : "coalesce('chat:' || conversation, origin || ':' || id)";
  const stmt = "WITH source AS (" + parts.join(" UNION ALL ") + "), ranked AS (" +
    "SELECT *, row_number() OVER (PARTITION BY agent," + group + " ORDER BY " + order + ") AS rn FROM source" +
    (filters.length ? " WHERE " + filters.join(" AND ") : "") + ") SELECT * FROM ranked WHERE rn=1";
  return async (cursor: Position | undefined, size: number) => {
    const after = cursor ? " AND (at,agent,origin,id) < (" + cursor.map((_, i) => "$" + (values.length + i + 1)).join(",") + ")" : "";
    return await sql(stmt + after + " ORDER BY " + order + " LIMIT " + size, [...values, ...cursor ?? []]) as Candidate[];
  };
}

export async function activityPage(
  query: ActivityQuery, agents: Agent[], schedules: Occurrence[],
  authorize: ((row: Record<string, unknown>) => Promise<ChannelConversation | undefined>) | undefined,
  signal: AbortSignal,
): Promise<ActivityPage> {
  const scope = agents.filter(agent => inScope(query, agent));
  if (!scope.length) return { rows: [] };
  const page = candidates(query, scope, !!authorize, schedules);
  const rows: ActivitySummary[] = [];
  let size = Math.max(12, query.size + 1);
  let cursor = query.cursor;
  let last: Position | undefined;
  for (;;) {
    signal.throwIfAborted();
    const batch = await page(cursor, size);
    for (let i = 0; i < batch.length; i += 8) {
      signal.throwIfAborted();
      const chunk = batch.slice(i, i + 8);
      const grants = await Promise.all(chunk.map(row =>
        row.origin !== "run" && row.conversation && row.session_id ? authorize?.(row) : undefined));
      for (const [j, row] of chunk.entries()) {
        const channel = grants[j];
        if ((row.origin === "channel" || row.origin === "schedule" && row.conversation) && !channel) continue;
        if (rows.length === query.size) {
          return { rows, next: Buffer.from(JSON.stringify(last)).toString("base64url") };
        }
        last = key(row);
        const kind = row.origin === "schedule" ? "schedule"
          : query.type !== "runs" && row.conversation ? "chat" : "run";
        rows.push({
          kind, id: kind === "chat" ? row.conversation! : row.id,
          agentId: row.agent, subject: row.subject || channel?.label || "Untitled",
          createdAt: row.at, status: row.status ?? undefined,
          conversationId: row.conversation ?? undefined, turnId: row.turn ?? undefined,
          source: channel?.source, readOnly: channel?.readOnly, scheduled: !!row.scheduled || channel?.scheduled,
        });
      }
    }
    if (batch.length < size) return { rows };
    cursor = key(batch[batch.length - 1]);
    // Long stretches of denied rows should not re-sort a large history for
    // every few grants. Authorization still stops at the first page + one.
    size = Math.min(512, size * 2);
  }
}
