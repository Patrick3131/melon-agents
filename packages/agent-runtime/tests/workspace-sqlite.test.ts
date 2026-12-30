import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { databases } from "../workspace/sqlite/index";

async function fixture(t: import("node:test").TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "managed-sqlite-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = databases(dir);
  const run = (action: string, input = {}, signal?: AbortSignal) =>
    db.run({ action, name: "ads", ...input }, true, signal);
  const created = await run("create", { statements: [
    { sql: "CREATE TABLE advertisers(id INTEGER PRIMARY KEY, name TEXT UNIQUE)" },
    { sql: "CREATE TABLE ads(id INTEGER PRIMARY KEY, advertiser INTEGER REFERENCES advertisers(id))" },
    { sql: "CREATE INDEX lookup ON ads(advertiser)" },
    { sql: "CREATE VIEW names AS SELECT name FROM advertisers" },
    { sql: "INSERT INTO advertisers(name) VALUES (?),(?)", params: ["München", "Berlin"] },
  ] });
  assert.ok("revision" in created);
  return { dir, db, run, revision: created.revision };
}

test("discovery, schema, stable reads, stale edits, deletion and restore", async t => {
  const { db, run, revision } = await fixture(t);
  assert.deepEqual(await db.run({ action: "list" }, false), { databases: ["ads"] });
  const schema = await run("schema");
  assert.ok("objects" in schema);
  assert.equal(schema.objects?.find(o => o.name === "ads")?.references?.length, 1);
  const query = { sql: "SELECT name FROM names ORDER BY name", limit: 1 };
  assert.deepEqual(await run("query", query), { columns: ["name"], rows: [["Berlin"]], revision, next: 1 });
  const update = () => run("write", { revision, statements: [{ sql: "ALTER TABLE advertisers ADD COLUMN score INTEGER DEFAULT 2" }] });
  const results = await Promise.allSettled([update(),update()]);
  const success = results.find(item => item.status === "fulfilled");
  const conflict = results.find(item => item.status === "rejected");
  assert.ok(success && "revision" in success.value);
  assert.equal(conflict?.reason.status, 409);
  const next = success.value.revision;
  await assert.rejects(run("query", { ...query, revision, offset: 1 }), { status: 409 });
  await run("delete", { revision: next });
  await assert.rejects(run("schema"), { status: 404 });
  await run("restore", { revision: null, snapshot: next });
  const current = await run("query", { sql: "SELECT score FROM advertisers" });
  assert.ok("rows" in current);
  assert.deepEqual(current.rows, [[2],[2]]);
  await run("restore", { revision: next, snapshot: revision });
  assert.deepEqual(await run("schema"), schema);
});

test("read grants, invalid operations, cancellation and foreign key errors leave original data intact", async t => {
  const { dir, db, run, revision } = await fixture(t);
  await assert.rejects(db.run({ action: "delete", name: "ads", revision }, false), { status: 403 });
  await assert.rejects(db.run({ action: "schema", name: "../ads" }, false));
  for (const sql of ["DELETE FROM ads", "SELECT 1; SELECT 2", "PRAGMA writable_schema=ON", "ATTACH ':memory:' AS other"])
    await assert.rejects(run("query", { sql }), { status: 400 });
  await assert.rejects(run("write", { revision, statements: [
    { sql: "DELETE FROM advertisers" }, { sql: "INSERT INTO ads VALUES (1, 23)" },
  ] }), { status: 400 });
  const controller = new AbortController();
  const slow = run("write", { revision, statements: [
    { sql: "DELETE FROM advertisers" },
    { sql: "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT sum(i) FROM n" },
  ] }, controller.signal);
  const timer = setTimeout(() => controller.abort(), 150);
  try { await assert.rejects(slow, { name: "AbortError" }); } finally { clearTimeout(timer); }
  assert.deepEqual(await run("query", { sql: "SELECT count(*) FROM advertisers" }),
    { columns: ["count(*)"], rows: [[2]], revision });
  assert.deepEqual((await readdir(dir)).sort(), ["ads.sqlite","history"]);
});
