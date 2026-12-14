import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "melon-history-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
after(() => rmSync(dir, { recursive: true, force: true }));
const { sql, listRuns } = await import("../src/store");
const { historyQuery, runHistory } = await import("../src/runs/history");

test("run pages search all records, order ties consistently and keep conversations intact", async () => {
  const page = (params: Record<string, string>) =>
    runHistory(historyQuery.parse({ page: "1", ...params }), ["chat"]);
  const empty = await page({});
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.rows, []);
  for (let n = 0; n < 203; n++) {
    const id = String(n).padStart(3, "0");
    await sql(`INSERT INTO melon_runs (id,agent,version,name,input,status,created,updated)
      VALUES ($1,'job','1',$2,'{}',$3,'2026-01-01','2026-01-01')`,
      [id, n ? "Test" : "Old 100%_match", n ? "completed" : "failed"]);
  }
  assert.equal((await listRuns()).length, 200);
  const last = await page({page: "21"});
  assert.equal(last.pages, 21);
  assert.deepEqual(last.rows.map(r => r.id), ["002","001","000"]);
  assert.equal((await page({q: "%_MATCH"})).total, 1);
  assert.equal((await page({status: "failed"})).rows[0].id, "000");
  for (const id of ["a","b"]) {
    await sql(`INSERT INTO melon_runs (id,agent,version,name,input,status,created,updated)
      VALUES ($1,'chat','1','Chat','{}','completed',$2,$2)`,[id,id === "a" ? "2025" : "2027"]);
    await sql("INSERT INTO melon_turns (run_id,conversation,agent,subject) VALUES ($1,'thread','chat','Conversation')",[id]);
  }
  assert.equal((await page({})).total, 203);
  const grouped = await page({chats:"1",size:"1"});
  assert.equal(grouped.total, 205);
  assert.equal(grouped.pages, 204);
  assert.deepEqual(grouped.rows.map(r => r.id), ["b","a"]);
  assert.equal((await page({chats:"1",size:"1",flat:"1"})).pages, 205);
  assert.equal((await page({chats:"1",q:"conversation"})).pages, 1);
  assert.deepEqual((await listRuns("thread")).map(r => r.id), ["a","b"]);
});

test("reject invalid page numbers and unbounded sizes", () => {
  for (const page of ["-1", "0", "1.5", "abc"]) assert.equal(historyQuery.safeParse({page}).success, false);
  assert.equal(historyQuery.safeParse({page: "1", size: "101"}).success, false);
});
