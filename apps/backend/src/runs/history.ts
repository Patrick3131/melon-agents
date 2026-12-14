import { z } from "zod";
import { runSummaries, sql } from "../store";

export const historyQuery = z.strictObject({
  page: z.coerce.number().int().positive().max(10000000),
  size: z.coerce.number().int().min(1).max(100).default(10),
  q: z.string().trim().max(250).default(""),
  status: z.enum(["all", "queued", "running", "completed", "failed", "cancelled"]).default("all"),
  chats: z.enum(["0", "1"]).default("0"),
  flat: z.enum(["0", "1"]).default("0"),
});

export async function runHistory(query: z.infer<typeof historyQuery>, chats: string[]) {
  const args: (string | number)[] = [];
  function bind(value: string | number) {
    return "$" + args.push(value);
  }
  const chat = chats.length ? `"agentId" IN (${chats.map(bind).join(",")})` : "false";
  const filters = [query.chats === "1" ? "true" : "NOT is_chat"];
  if (query.status !== "all") filters.push("status=" + bind(query.status));
  if (query.q) {
    const literal = query.q.toLowerCase().replace(/[!%_]/g, "!$&");
    filters.push(`lower(coalesce(subject,'') || ' ' || "agentName" || ' ' || id) LIKE ${bind("%" + literal + "%")} ESCAPE '!'`);
  }
  const offset = bind((query.page - 1) * query.size);
  const end = bind(query.page * query.size);
  // Rank matching groups by their newest turn before slicing. Tied timestamps
  // use the stable group identity so turns never straddle a page boundary.
  const key = query.flat === "1" ? "id" : `coalesce('chat:' || "conversationId", 'run:' || id)`;
  const result = await sql(`
    WITH history AS (SELECT *, ${chat} AS is_chat FROM (${runSummaries}) AS summaries),
    matches AS (
      SELECT *, ${key} AS bucket FROM history WHERE ${filters.join(" AND ")}
    ), grouped AS (
      SELECT *, max("createdAt") OVER (PARTITION BY "agentId",bucket) AS latest FROM matches
    ), ranked AS (
      SELECT *, dense_rank() OVER (ORDER BY latest DESC,bucket DESC,"agentId") AS position_no FROM grouped
    ), stats AS (
      SELECT count(*) AS total, max(position_no) AS buckets, count("conversationId") AS turns,
        EXISTS(SELECT 1 FROM history WHERE is_chat) AS has_chats,
        EXISTS(SELECT 1 FROM history WHERE status IN ('queued','running')) AS active
      FROM ranked
    )
    SELECT stats.*, id,"agentId","agentName","createdAt",status,"conversationId",subject,"turnId"
    FROM stats LEFT JOIN ranked ON position_no > ${offset} AND position_no <= ${end}
    ORDER BY position_no,"createdAt" DESC,id DESC`, args);
  const stats = result[0];
  return {
    total: Number(stats.total),
    pages: Math.ceil(Number(stats.buckets) / query.size),
    hasChats: Boolean(stats.has_chats),
    hasGroups: Number(stats.turns) > 0,
    active: Boolean(stats.active),
    rows: result.filter(row => row.id).map(({ id, agentId, agentName, createdAt, status, conversationId, subject, turnId }) =>
      ({ id, agentId, agentName, createdAt, status, conversationId, subject, turnId })),
  };
}
