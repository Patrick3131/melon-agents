import { mkdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { itemFailed, reviewReasons, type ReviewFailure, redact, type Activity, type Run, type RunContext, type Json, type Status } from "@melon/agent-contract";
import type { Query } from "@melon/agent-runtime/host";
import { storage } from "./config";

type Param = string | number;

let connection: Promise<Query> | undefined;
async function connect(): Promise<Query> {
  let query: Query;
  if (storage.postgres) {
    if (!storage.url) throw new Error("WORKFLOW_POSTGRES_URL is required");
    const db = new Pool({ connectionString: storage.url });
    query = async (sql, args) => (await db.query(sql, args)).rows;
  } else {
    mkdirSync(storage.directory, { recursive: true });
    const db = new DatabaseSync(resolve(storage.directory, "workbench.sqlite"));
    db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000");
    query = async (sql, args = []) => {
      const params: Param[] = [];
      const statement = sql.replace(/\$(\d+)/g, (_, n) => {
        params.push(args[Number(n) - 1]);
        return "?";
      });
      return db.prepare(statement).all(...params);
    };
  }
  await query(
    "CREATE TABLE IF NOT EXISTS melon_runs (id TEXT PRIMARY KEY, agent TEXT NOT NULL, version TEXT NOT NULL, name TEXT NOT NULL, input TEXT NOT NULL, workflow TEXT, status TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, result TEXT, error TEXT)",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS melon_activity (run_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, time TEXT NOT NULL, parent TEXT, data TEXT, PRIMARY KEY(run_id,id))",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS melon_screenshots (run_id TEXT NOT NULL, id TEXT NOT NULL, media_type TEXT NOT NULL, image TEXT NOT NULL, PRIMARY KEY(run_id,id))",
  );
  await query("CREATE TABLE IF NOT EXISTS melon_pages (run_id TEXT, key TEXT, data TEXT NOT NULL, PRIMARY KEY(run_id,key))");
  await query("CREATE TABLE IF NOT EXISTS melon_resumptions (source TEXT PRIMARY KEY, continuation TEXT UNIQUE NOT NULL)");
  await query("CREATE TABLE IF NOT EXISTS melon_coordination (run_id TEXT PRIMARY KEY, workflow TEXT, cycle INTEGER NOT NULL, attempt INTEGER NOT NULL, state TEXT NOT NULL)");
  // A resumed workflow restarts the step counters at one on the same run.
  if (storage.postgres) {
    await query("ALTER TABLE melon_coordination ADD COLUMN IF NOT EXISTS workflow TEXT");
  } else if (!(await query("PRAGMA table_info(melon_coordination)")).some(row => row.name === "workflow")) {
    await query("ALTER TABLE melon_coordination ADD COLUMN workflow TEXT");
  }
  await query("CREATE INDEX IF NOT EXISTS melon_activity_time ON melon_activity(run_id,time,id)");
  await query(`CREATE TABLE IF NOT EXISTS melon_turns (
    run_id TEXT PRIMARY KEY, conversation TEXT NOT NULL, predecessor TEXT UNIQUE,
    agent TEXT NOT NULL, subject TEXT NOT NULL, delivery TEXT, turn TEXT,
    UNIQUE(conversation,turn)
  )`);
  await query(`CREATE TABLE IF NOT EXISTS melon_workspace_children (
    session_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, scope TEXT NOT NULL
  )`);
  await query(`CREATE TABLE IF NOT EXISTS melon_channel_sessions (
    id TEXT PRIMARY KEY, agent TEXT NOT NULL, session_id TEXT NOT NULL,
    address TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(agent, session_id)
  )`);
  if (storage.postgres) {
    await query("ALTER TABLE melon_channel_sessions ADD COLUMN IF NOT EXISTS subject TEXT");
  } else if (!(await query("PRAGMA table_info(melon_channel_sessions)")).some(row => row.name === "subject")) {
    await query("ALTER TABLE melon_channel_sessions ADD COLUMN subject TEXT");
  }
  await query(`CREATE TABLE IF NOT EXISTS melon_schedule_sessions (
    agent TEXT NOT NULL, occurrence TEXT NOT NULL, conversation TEXT NOT NULL,
    delivery TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY(agent, occurrence)
  )`);
  await query("CREATE INDEX IF NOT EXISTS melon_schedule_chat ON melon_schedule_sessions(conversation, agent)");
  await query(`CREATE TABLE IF NOT EXISTS melon_database_changes (
    position ${storage.postgres ? "BIGSERIAL PRIMARY KEY" : "INTEGER PRIMARY KEY"},
    scope TEXT NOT NULL, name TEXT NOT NULL, action TEXT NOT NULL, revision TEXT,
    author TEXT NOT NULL, saved TEXT NOT NULL, conversation TEXT, source_turn TEXT
  )`);
  await query("CREATE INDEX IF NOT EXISTS melon_database_history ON melon_database_changes(scope,name,position)");
  await query("CREATE INDEX IF NOT EXISTS melon_database_chat ON melon_database_changes(conversation,scope,name)");
  await query(`CREATE TABLE IF NOT EXISTS melon_script_authors (
    scope TEXT NOT NULL, path TEXT NOT NULL, digest TEXT NOT NULL, author TEXT NOT NULL,
    PRIMARY KEY(scope,path)
  )`);
  await query(`CREATE TABLE IF NOT EXISTS melon_file_edits (
    position ${storage.postgres ? "BIGSERIAL PRIMARY KEY" : "INTEGER PRIMARY KEY"},
    event TEXT UNIQUE NOT NULL, scope TEXT NOT NULL, asset TEXT NOT NULL,
    path TEXT NOT NULL, author TEXT NOT NULL, saved TEXT NOT NULL,
    digest TEXT NOT NULL, body TEXT NOT NULL, pending INTEGER NOT NULL
  )`);
  if (storage.postgres) {
    await query("ALTER TABLE melon_file_edits ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'edit'");
  } else if (!(await query("PRAGMA table_info(melon_file_edits)")).some(row => row.name === "kind")) {
    await query("ALTER TABLE melon_file_edits ADD COLUMN kind TEXT NOT NULL DEFAULT 'edit'");
  }
  for (const table of ["melon_file_edits", "melon_script_authors"]) {
    const fields = storage.postgres ? [] : await query("PRAGMA table_info(" + table + ")");
    for (const column of ["conversation", "source_turn", "source_folder"]) {
      if (storage.postgres || !fields.some(field => field.name === column))
        await query("ALTER TABLE " + table + " ADD COLUMN " +
          (storage.postgres ? "IF NOT EXISTS " : "") + column + " TEXT");
    }
    await query("CREATE INDEX IF NOT EXISTS " + table + "_chat ON " + table +
      "(conversation) WHERE conversation IS NOT NULL");
  }
  await query("CREATE INDEX IF NOT EXISTS melon_file_pending ON melon_file_edits(scope,pending)");
  await query("CREATE INDEX IF NOT EXISTS melon_file_path ON melon_file_edits(scope,path,position)");
  await query("CREATE INDEX IF NOT EXISTS melon_file_asset ON melon_file_edits(scope,asset,position)");
  return query;
}
export async function sql(stmt: string, args: Param[] = []) {
  connection ??= connect().catch((e) => {
    connection = undefined;
    throw e;
  });
  return (await connection)(stmt, args);
}
const now = () => new Date().toISOString();
const base =
  "SELECT r.*, t.conversation, t.subject, t.turn, (SELECT count(*) FROM melon_activity a WHERE a.run_id=r.id AND a.parent='run') AS done FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id";
function map(row: Record<string, unknown>): Run {
  return {
    id: String(row.id),
    agentId: String(row.agent),
    ...(row.conversation && typeof row.conversation === "string" ? {conversationId: row.conversation, subject: String(row.subject), turnId: row.turn ? String(row.turn) : undefined} : {}),
    agentName: String(row.name),
    version: String(row.version),
    input: JSON.parse(String(row.input)),
    status: row.status as Status,
    createdAt: String(row.created),
    updatedAt: String(row.updated),
    total: Number(row.total),
    done: Number(row.done),
    workflowId: row.workflow ? String(row.workflow) : undefined,
    result: row.result ? JSON.parse(String(row.result)) : undefined,
    error: row.error ? String(row.error) : undefined,
  };
}
export async function progressFor(run: Run, spec: {unit: string; help: string; setupCount: number}) {
  // Read only classification fields. Outputs can contain entire reports.
  const field = (key: string) => storage.postgres
    ? "data::json->>'" + key + "'" : "json_extract(data, '$." + key + "')";
  const rows = await sql(`SELECT id,parent,title,${field("phase")} AS phase,${field("status")} AS status,
    CASE WHEN id='run' THEN data END AS header FROM melon_activity WHERE run_id=$1 AND
    (id='run' OR parent='run' OR id=parent || '/start' OR (parent='' AND id LIKE 'discovery-%'))
    UNION ALL SELECT DISTINCT parent, parent, '', NULL, NULL, NULL FROM melon_activity WHERE run_id=$1 AND parent NOT IN ('','run') AND parent NOT LIKE 'discovery-%' AND parent NOT LIKE 'actor-%' AND parent != 'checkpoint'
      AND time >= COALESCE((SELECT MAX(time) FROM melon_activity WHERE run_id=$1 AND id LIKE 'resume-%'),'')`, [run.id]);
  const { unit, help, setupCount } = spec;
  const header = rows.find(row => row.id === "run")?.header;
  const legacy = new Set(header ? JSON.parse(String(header)).setupLabels : []);
  const preparation = (row: Record<string, unknown>) => row.phase != null
    ? row.phase === "prepare" : legacy.has(String(row.title).replace(/^Processing /, ""));
  const discovering = rows.filter(row => !row.parent && String(row.id).startsWith("discovery-")).length < setupCount;
  const total = Math.max(0, run.total - setupCount);
  const finished = rows.filter(row => row.parent === "run" && !preparation(row));
  const failed = finished.filter(row => itemFailed(row.status, String(row.title))).length;
  const active = new Set(rows.filter(row => row.id === row.parent).map(row => row.id));
  for (const row of rows) {
    if (row.parent === "run") active.delete(row.id);
    if (preparation(row)) active.delete(row.parent);
  }
  const running = run.status === "running" ? Math.min(Math.max(0, total - finished.length), active.size) : 0;
  return { unit, help, discovering, total, completed: finished.length - failed, failed, running };
}
export async function readConversation(id: string) {
  return (await sql(base+" WHERE t.conversation=$1 AND t.agent=r.agent ORDER BY r.created ASC", [id])).map(map);
}
// Summarize one row per chat, including reports saved before session binding.
// Only return the title of the initial request, never the full input or result.
export async function listConversations(agent: string, field: string) {
  const rows = await sql(`SELECT r.id,r.name,r.status,r.created,t.conversation,t.subject,
      CASE WHEN t.run_id IS NULL THEN r.input END AS legacy
    FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id AND t.agent=r.agent
    WHERE r.agent=$1 AND NOT EXISTS (
      SELECT 1 FROM melon_turns n JOIN melon_runs next_run ON next_run.id=n.run_id
      WHERE n.predecessor=r.id AND n.agent=r.agent
    ) ORDER BY r.created DESC,r.id DESC`,[agent]);
  return rows.map(row=>{
    const prompt = row.legacy ? JSON.parse(String(row.legacy))?.[field] : undefined;
    return {
      id:row.id, agentId:agent, agentName:row.name, status:row.status, createdAt:row.created,
      conversationId:row.conversation,
      subject: row.subject || (typeof prompt==="string" && prompt.trim().slice(0,100)) || row.name,
    };
  });
}
export const runSummaries = `SELECT t.conversation AS "conversationId",t.subject,t.turn AS "turnId",r.id,r.agent AS "agentId",r.name AS "agentName",COALESCE(c.status,r.status) AS status,r.created AS "createdAt"
     FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id LEFT JOIN melon_resumptions m ON m.source=r.id
     LEFT JOIN melon_runs c ON c.id=m.continuation
     WHERE NOT EXISTS (SELECT 1 FROM melon_resumptions x WHERE x.continuation=r.id)`;

export async function listRuns(conversation?: string) {
  return sql(runSummaries + (conversation
    ? " AND t.conversation=$1 ORDER BY r.created ASC"
    : " ORDER BY r.created DESC,r.id DESC LIMIT 200"), conversation ? [conversation] : []);
}
export async function readRun(id: string) {
  const [row] = await sql(base + " WHERE r.id=$1", [id]);
  return row ? map(row) : undefined;
}
export interface Owner { workflowId: string; cycle: number; attempt: number }

// Scope the write itself. A replacement worker can take over while the old
// worker is awaiting a provider, even if its preflight check succeeded.
function activeRun(params: Param[], owner?: Owner | string) {
  const active = "r.id=$1 AND r.status='running'";
  if (owner === undefined) return `EXISTS (SELECT 1 FROM melon_runs r WHERE ${active})`;
  const workflow = params.push(typeof owner === "string" ? owner : owner.workflowId);
  if (typeof owner === "string")
    return `EXISTS (SELECT 1 FROM melon_runs r WHERE ${active} AND r.workflow=$${workflow}
      ${storage.postgres ? "FOR SHARE" : ""})`;
  const cycle = params.push(owner.cycle);
  const attempt = params.push(owner.attempt);
  return `EXISTS (SELECT 1 FROM melon_runs r JOIN melon_coordination c ON c.run_id=r.id
    WHERE ${active} AND r.workflow=$${workflow} AND c.workflow=r.workflow
      AND c.cycle=$${cycle} AND c.attempt=$${attempt} AND c.state='running'
    ${storage.postgres ? "FOR SHARE OF r,c" : ""})`;
}
export async function isRunning(id: string, owner?: Owner | string) {
  const params = [id];
  return (await sql(`SELECT 1 WHERE ${activeRun(params, owner)}`, params)).length > 0;
}
export async function setRunTotal(id: string, total: number, owner?: Owner) {
  const params = [id, total, now()];
  await sql(`UPDATE melon_runs SET total=$2,updated=$3 WHERE id=$1 AND status='running'
    AND ${activeRun(params, owner)}`, params);
}
export async function reserve(
  id: string,
  agent: string,
  name: string,
  version: string,
  input: Json,
  total: number,
) {
  const encoded = JSON.stringify(input);
  await sql(
    "INSERT INTO melon_runs (id,agent,name,version,input,total,status,created,updated) VALUES ($1,$2,$3,$4,$5,$6,'queued',$7,$7) ON CONFLICT(id) DO NOTHING",
    [id, agent, name, version, encoded, total, now()],
  );
  const run = await readRun(id);
  if (!run || run.agentId !== agent || JSON.stringify(run.input) !== encoded)
    throw new Error("Launch ID already used with different inputs");
  return run;
}
export async function failLaunch(id: string) {
  await sql("UPDATE melon_runs SET status='failed',updated=$2,error=$3 WHERE id=$1 AND status='queued' AND workflow IS NULL",
    [id, now(), "Eve could not launch this workflow. Check the backend log and retry."]);
}
export async function claim(id: string, wid: string) {
  return (
    (
      await sql(
        "UPDATE melon_runs SET workflow=$2,status='running',updated=$3 WHERE id=$1 AND (workflow IS NULL OR workflow=$2) AND status IN ('queued','running') RETURNING id",
        [id, wid, now()],
      )
    ).length > 0
  );
}
// Compare and swap the workflow before scheduling any work. A repeated click
// racing this request cannot claim the new workflow, even if it already failed.
export async function claimResume(id: string, workflowId: string, previousWorkflowId: string, replay = false) {
  if (!workflowId || !previousWorkflowId || previousWorkflowId === workflowId) return false;
  const rows = await sql(`UPDATE melon_runs SET workflow=$2,status='running',updated=$3,result=NULL,error=NULL
    WHERE id=$1 AND workflow=$4 AND status IN ('failed','cancelled') RETURNING id`,
    [id, workflowId, now(), previousWorkflowId]);
  // A worker can be lost between the claim and the event. The workflow guard
  // lets only its own replay fill that gap. The event has a stable, unique ID.
  if (!rows.length && !(replay && await isRunning(id, workflowId))) return false;
  await saveEvent(id, { id: "resume-" + workflowId, title: "Run resumed", data: { kind: "resume" } }, workflowId);
  return true;
}
export async function saveEvent(run: string, event: Omit<Activity, "time">, owner?: Owner | string) {
  const params = [
    run, event.id, event.title, now(), event.parent ?? "",
    event.data === undefined ? "" : JSON.stringify(redact(event.data)),
  ];
  await sql(
    `INSERT INTO melon_activity(run_id,id,title,time,parent,data)
     SELECT $1,$2,$3,$4,$5,NULLIF($6,'') WHERE ${activeRun(params, owner)}
     ON CONFLICT(run_id,id) DO NOTHING`, params,
  );
}
export async function reviewRecords(run: string) {
  const rows = await sql(`SELECT id,parent,title,data FROM melon_activity WHERE run_id=$1
    AND (parent='run' OR id LIKE '%/error-%' OR id LIKE '%/limit') ORDER BY time,id`, [run]);
  const outputs = new Map<string, { input: Json; output: Json; failed: boolean }>();
  const errors = new Map<string, ReviewFailure>();
  for (const row of rows) {
    if (!row.data) continue;
    const data = JSON.parse(String(row.data));
    if (row.parent === "run" && "output" in data) {
      if (data.kind === "item" && Object.hasOwn(reviewReasons, data.reason)) errors.set(String(row.id), data.reason);
      outputs.set(String(row.id), { input: data.input, output: data.output,
        failed: itemFailed(data.status, String(row.title)) });
    } else if (!data.kind && row.title === "Assessment budget reached") errors.set(String(row.parent), "legacyBudget");
    else if (data.kind === "review-error" && Object.hasOwn(reviewReasons, data.reason))
      errors.set(String(row.parent), data.reason);
  }
  return { outputs, errors };
}
export async function completedItemOutputs(id: string): Promise<Json[]> {
  const rows = await sql("SELECT data FROM melon_activity WHERE run_id=$1 AND parent='run' ORDER BY id", [id]);
  return rows.flatMap(row => {
    const data = row.data && JSON.parse(String(row.data));
    return data && "output" in data ? [data.output] : [];
  });
}
export async function savedOutput(
  run: string,
  item: string,
): Promise<{ output: Json } | undefined> {
  const [row] = await sql(
    "SELECT data FROM melon_activity WHERE run_id=$1 AND id=$2",
    [run, item],
  );
  return row ? JSON.parse(String(row.data)) : undefined;
}
export function reportForItem(runId: string, itemId: string, owner?: Owner): RunContext["report"] {
  return (key, title, data) => {
    // Observation numbers and end markers can be reused after a restart.
    // Keep each receipt in history without changing the model's citation ID.
    const perAttempt = data && typeof data === "object" &&
      (("kind" in data && data.kind === "actor-end") || ("observationId" in data && !("kind" in data)));
    const suffix = owner && perAttempt ? "/" + owner.workflowId + "/" + owner.cycle + "/" + owner.attempt : "";
    return saveEvent(runId, { id: itemId + "/" + key + suffix, parent: itemId, title, data }, owner);
  };
}
export async function saveScreenshot(run: string, key: string, imageBase64: string, owner?: Owner) {
  if (!/^[\w-]{1,120}$/.test(key) || imageBase64.length > 12_000_000) {
    throw new Error("Invalid screenshot key or size");
  }
  const image = Buffer.from(imageBase64, "base64");
  const png = image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = image[0] === 255 && image[1] === 216 && image[2] === 255;
  if (!png && !jpeg) throw new Error("Expected a PNG or JPEG screenshot");
  const imageId = createHash("sha256").update(key).update("\0").update(image).digest("hex");
  const params = [run, imageId, png ? "image/png" : "image/jpeg", image.toString("base64")];
  await sql(
    `INSERT INTO melon_screenshots(run_id,id,media_type,image) SELECT $1,$2,$3,$4
     WHERE ${activeRun(params, owner)} ON CONFLICT(run_id,id) DO NOTHING`, params,
  );
  return `/api/runs/${run}/evidence/${imageId}`;
}
export async function readScreenshot(run: string, key: string) {
  const [record] = await sql("SELECT media_type,image FROM melon_screenshots WHERE run_id=$1 AND id=$2", [run, key]);
  return record && { type: String(record.media_type), bytes: Buffer.from(String(record.image), "base64") };
}
export async function events(run: string, since = ""): Promise<Activity[]> {
  return (
    await sql("SELECT * FROM melon_activity WHERE run_id=$1 AND (parent IS NULL OR parent != 'checkpoint') AND time >= $2 ORDER BY time,id", [
      run, since,
    ])
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    time: String(r.time),
    parent: r.parent ? String(r.parent) : undefined,
    data: r.data ? JSON.parse(String(r.data)) : undefined,
  }));
}
export async function eventDetail(run: string, id: string) {
  const [row] = await sql("SELECT data FROM melon_activity WHERE run_id=$1 AND id=$2", [run, id]);
  return row?.data ? JSON.parse(String(row.data)) : null;
}

export async function settle(
  id: string,
  status: Status,
  result?: Json,
  error?: string,
  owner?: Owner | string,
) {
  const params = [id, status, now(), result === undefined ? "" : JSON.stringify(redact(result)), error ?? ""];
  const guard = typeof owner === "string" ? " AND workflow=$" + params.push(owner)
    : owner ? " AND " + activeRun(params, owner) : "";
  const rows = await sql(`UPDATE melon_runs SET status=$2,updated=$3,result=NULLIF($4,''),error=NULLIF($5,'')
    WHERE id=$1 AND status IN ('queued','running')${guard} RETURNING id`, params);
  if (rows.length) await sql(`DELETE FROM melon_pages WHERE run_id=$1
    AND NOT EXISTS (SELECT 1 FROM melon_runs WHERE id=$1 AND status='running')`, [id]);
}

// Reuse only sanitized, successful observations within this run, including step retries.
const inFlight = new Map<string, Promise<Json>>();
export async function inspectPage(run: string, input: string, fetch: () => Promise<Json>, owner?: Owner): Promise<Json> {
  const id = JSON.stringify([run, owner, input]);
  const existing = inFlight.get(id);
  if (existing) return existing;
  const pending = loadPage(run, input, fetch, owner);
  inFlight.set(id, pending);
  try { return await pending; }
  finally { inFlight.delete(id); }
}

async function loadPage(run: string, input: string, fetch: () => Promise<Json>, owner?: Owner): Promise<Json> {
  const key = createHash("sha256").update(input).digest("hex");
  const [page] = await sql("SELECT data FROM melon_pages WHERE run_id=$1 AND key=$2", [run, key]);
  if (page) return JSON.parse(String(page.data));
  if (owner && !(await isRunning(run, owner))) throw new Error("Run stopped");
  const result = await fetch();
  if (result && typeof result === "object" && "fresh" in result && result.fresh && result.navigationSucceeded) {
    const params = [run, key, JSON.stringify(redact(result))];
    await sql(`INSERT INTO melon_pages(run_id,key,data) SELECT $1,$2,$3
      WHERE ${activeRun(params, owner)} ON CONFLICT DO NOTHING`, params);
  }
  return result;
}

// Each private installation has one dashboard operator. A successor can only
// claim the latest turn. Concurrent retries reuse the same binding.
export async function bindTurn(id: string, agent: string, title: string, after?: string) {
  if (after) {
    await sql(`INSERT INTO melon_turns(run_id,conversation,agent,subject,predecessor)
      SELECT $1,t.conversation,t.agent,t.subject,t.run_id FROM melon_turns t
      JOIN melon_runs r ON r.id=t.run_id
      WHERE t.run_id=$2 AND t.agent=$3 AND r.agent=$3 AND (r.status IN ('running','queued') OR (r.status='completed' AND t.turn IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM melon_runs WHERE id=$1)
      ON CONFLICT DO NOTHING`, [id,after,agent]);
  } else {
    await sql(`INSERT INTO melon_turns(run_id,conversation,agent,subject)
      SELECT $1,$1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM melon_runs WHERE id=$1)
      ON CONFLICT DO NOTHING`, [id,agent,title.slice(0,100)]);
  }
  const [row] = await sql("SELECT * FROM melon_turns WHERE run_id=$1", [id]);
  return row?.agent === agent && (row.predecessor ?? undefined) === after;
}

// A follow-up or scheduled delivery to an existing chat keeps the original address.
export async function registerConversation(agent: string, session: string, address: string, updated = now()) {
  // Only a verified thread in the same owner's DM can replace a pending report.
  const thread = /^(T[A-Z0-9]+)\/(D[A-Z0-9]+)\/\d{10}\.\d{1,9}\/([UW][A-Z0-9]+)$/.exec(address);
  const placeholder = thread ? ["scheduled-owner", thread[1], thread[2], thread[3]].join("/") : "";
  const [row] = await sql(
    `INSERT INTO melon_channel_sessions(id,agent,session_id,address,updated)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT(agent,session_id) DO UPDATE SET
       address = CASE WHEN melon_channel_sessions.address=$6 THEN excluded.address ELSE melon_channel_sessions.address END,
       updated =
       CASE WHEN excluded.updated > melon_channel_sessions.updated THEN excluded.updated
       ELSE melon_channel_sessions.updated END RETURNING id`,
    [randomUUID(), agent, session, address, updated, placeholder],
  );
  return String(row.id);
}
