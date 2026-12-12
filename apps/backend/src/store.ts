import { mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { redact, type Activity, type Run, type RunContext, type Json, type Status } from "@melon/agent-contract";
import { storage } from "./config";

type Param = string | number;
type Query = (
  sql: string,
  args?: Param[],
) => Promise<Record<string, unknown>[]>;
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
  await query("CREATE INDEX IF NOT EXISTS melon_activity_time ON melon_activity(run_id,time,id)");
  return query;
}
async function sql(stmt: string, args: Param[] = []) {
  connection ??= connect().catch((e) => {
    connection = undefined;
    throw e;
  });
  return (await connection)(stmt, args);
}
const now = () => new Date().toISOString();
const base =
  "SELECT r.*, (SELECT count(*) FROM melon_activity a WHERE a.run_id=r.id AND a.parent IN ('run','audit')) AS done FROM melon_runs r";
function map(row: Record<string, unknown>): Run {
  return {
    id: String(row.id),
    agentId: String(row.agent),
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
export async function progressFor(run: Run, spec: {unit: string; help: string; setupLabels: string[]}) {
  const rows = await sql(`SELECT id,parent,title FROM melon_activity WHERE run_id=$1 AND
    (parent='run' OR id=parent || '/start' OR (parent='' AND id LIKE 'discovery-%'))
    UNION ALL SELECT DISTINCT parent, parent, '' FROM melon_activity WHERE run_id=$1 AND parent NOT IN ('','run','audit') AND parent NOT LIKE 'discovery-%'`, [run.id]);
  const { unit, help, setupLabels } = spec;
  const setup = new Set(setupLabels);
  const discovering = rows.filter(row => !row.parent && String(row.id).startsWith("discovery-")).length < setup.size;
  const total = Math.max(0, run.total - setup.size);
  const finished = rows.filter(row => row.parent === "run" && !setup.has(String(row.title)));
  const failed = finished.filter(row => String(row.title).startsWith("Review failed: ")).length;
  const active = new Set(rows.filter(row => row.id === row.parent).map(row => row.id));
  for (const row of rows) {
    if (row.parent === "run") active.delete(row.id);
    if (setup.has(String(row.title).replace(/^Processing /, ""))) active.delete(row.parent);
  }
  const running = run.status === "running" ? Math.min(Math.max(0, total - finished.length), active.size) : 0;
  return { unit, help, discovering, total, completed: finished.length - failed, failed, running };
}
export async function listRuns() {
  const rows = await sql(
    'SELECT id,agent AS "agentId",name AS "agentName",status,created AS "createdAt" FROM melon_runs ORDER BY created DESC LIMIT 200',
  );
  return rows;
}
export async function readRun(id: string) {
  const [row] = await sql(base + " WHERE r.id=$1", [id]);
  return row ? map(row) : undefined;
}
export async function isRunning(id: string) {
  return (
    (
      await sql("SELECT id FROM melon_runs WHERE id=$1 AND status='running'", [
        id,
      ])
    ).length > 0
  );
}
export async function setRunTotal(id: string, total: number) {
  await sql(
    "UPDATE melon_runs SET total=$2,updated=$3 WHERE id=$1 AND status='running'",
    [id, total, now()],
  );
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
export async function saveEvent(run: string, event: Omit<Activity, "time">) {
  await sql(
    "INSERT INTO melon_activity(run_id,id,title,time,parent,data) SELECT $1,$2,$3,$4,$5,NULLIF($6,'') WHERE EXISTS (SELECT 1 FROM melon_runs WHERE id=$1 AND status='running') ON CONFLICT(run_id,id) DO NOTHING",
    [
      run,
      event.id,
      event.title,
      now(),
      event.parent ?? "",
      event.data === undefined ? "" : JSON.stringify(redact(event.data)),
    ],
  );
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
export function reportForItem(runId: string, itemId: string): RunContext["report"] {
  return (key, title, data) =>
    saveEvent(runId, { id: itemId + "/" + key, parent: itemId, title, data });
}
export async function saveScreenshot(run: string, key: string, imageBase64: string) {
  if (!/^[\w-]{1,120}$/.test(key) || imageBase64.length > 12_000_000) {
    throw new Error("Invalid screenshot key or size");
  }
  const image = Buffer.from(imageBase64, "base64");
  const png = image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = image[0] === 255 && image[1] === 216 && image[2] === 255;
  if (!png && !jpeg) throw new Error("Expected a PNG or JPEG screenshot");
  const imageId = createHash("sha256").update(key).update("\0").update(image).digest("hex");
  await sql(
    "INSERT INTO melon_screenshots(run_id,id,media_type,image) SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM melon_runs WHERE id=$1 AND status='running') ON CONFLICT(run_id,id) DO NOTHING",
    [run, imageId, png ? "image/png" : "image/jpeg", image.toString("base64")],
  );
  return `/api/runs/${run}/evidence/${imageId}`;
}
export async function readScreenshot(run: string, key: string) {
  const [record] = await sql("SELECT media_type,image FROM melon_screenshots WHERE run_id=$1 AND id=$2", [run, key]);
  return record && { type: String(record.media_type), bytes: Buffer.from(String(record.image), "base64") };
}
export async function events(run: string, since = ""): Promise<Activity[]> {
  return (
    await sql("SELECT * FROM melon_activity WHERE run_id=$1 AND time >= $2 ORDER BY time,id", [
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
) {
  await sql(
    "UPDATE melon_runs SET status=$2,updated=$3,result=NULLIF($4,''),error=NULLIF($5,'') WHERE id=$1 AND status IN ('queued','running')",
    [
      id,
      status,
      now(),
      result === undefined ? "" : JSON.stringify(redact(result)),
      error ?? "",
    ],
  );
  await sql("DELETE FROM melon_pages WHERE run_id=$1", [id]);
}

// Reuse only sanitized, successful observations within this run, including step retries.
const inFlight = new Map<string, Promise<Json>>();
export async function inspectPage(run: string, input: string, fetch: () => Promise<Json>): Promise<Json> {
  const id = run + "/" + input;
  const existing = inFlight.get(id);
  if (existing) return existing;
  const pending = loadPage(run, input, fetch);
  inFlight.set(id, pending);
  try { return await pending; }
  finally { inFlight.delete(id); }
}

async function loadPage(run: string, input: string, fetch: () => Promise<Json>): Promise<Json> {
  const key = createHash("sha256").update(input).digest("hex");
  const [page] = await sql("SELECT data FROM melon_pages WHERE run_id=$1 AND key=$2", [run, key]);
  if (page) return JSON.parse(String(page.data));
  const result = await fetch();
  if (result && typeof result === "object" && "fresh" in result && result.fresh && result.navigationSucceeded) {
    await sql("INSERT INTO melon_pages(run_id,key,data) SELECT $1,$2,$3 WHERE EXISTS (SELECT 1 FROM melon_runs WHERE id=$1 AND status='running') ON CONFLICT DO NOTHING",
      [run, key, JSON.stringify(redact(result))]);
  }
  return result;
}
