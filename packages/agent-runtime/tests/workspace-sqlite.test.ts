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

test("downloads pin one revision across writes and include every matching row", async t => {
  const { dir, db, run, revision } = await fixture(t);
  const native = await db.download("ads");
  const result = await run("write", { revision, statements: [
    { sql: "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 250) INSERT INTO advertisers(name) SELECT '='||i FROM n" },
  ] });
  assert.ok("revision" in result);
  const { buffer, text } = await import("node:stream/consumers");
  const { createHash } = await import("node:crypto");
  assert.equal(createHash("sha256").update(await buffer(native.stream)).digest("hex"), revision);
  const query = { sql: "SELECT name, NULL AS note FROM advertisers WHERE id > ? ORDER BY id", params: [2], revision: result.revision };
  const rows = JSON.parse(await text((await db.download("ads", { ...query, format:"json" })).stream));
  assert.equal(rows.length, 250);
  assert.deepEqual(rows[249], { name: "=250", note: null });
  const pending = await db.download("ads", { ...query, format:"csv" });
  await run("write", { revision: result.revision, statements: [{ sql: "DELETE FROM advertisers WHERE id > 2" }] });
  const csv = await text(pending.stream);
  assert.equal(csv.trimEnd().split("\r\n").length, 251);
  assert.ok(csv.includes('"\'=250"'));
  await assert.rejects(db.download("ads", { ...query, revision, format:"csv" }), { status: 409 });
  assert.deepEqual((await readdir(dir)).sort(), ["ads.sqlite","history"]);
});

test("connected application data stays read only, hides internal fields and exports a consistent revision", async t => {
  const { dir } = await fixture(t);
  const { DatabaseSync } = await import("node:sqlite");
  const source = join(dir, "source.db");
  const connected = databases(dir, { source, fields: { current_status:["company","status"] } });
  const read = (action: string, input = {}) => connected.run({ action, name:"notebook", ...input }, true);
  await assert.rejects(read("schema"), { status: 404 });
  assert.ok(!(await readdir(dir)).includes("source.db"));
  const app = new DatabaseSync(source);
  t.after(() => app.close());
  app.exec("CREATE TABLE decisions(company TEXT,status TEXT, principal TEXT); CREATE VIEW current_status AS SELECT * FROM decisions; INSERT INTO decisions VALUES ('Äpfel','new','internal')");
  const schema = await read("schema");
  assert.ok("revision" in schema);
  assert.doesNotMatch(JSON.stringify(schema), /principal|internal/);
  const query = { sql: "SELECT * FROM current_status", revision: schema.revision };
  const page = await read("query", query);
  assert.ok("rows" in page);
  assert.deepEqual(page.rows, [["Äpfel","new"]]);
  await assert.rejects(read("query", { sql: "SELECT principal FROM current_status" }), {status:400});
  await assert.rejects(read("write", { statements:[{sql:"DELETE FROM current_status"}], revision:schema.revision }), { status:403 });
  await assert.rejects(connected.download("notebook"), { status:403 });
  const { text } = await import("node:stream/consumers");
  const csv = await connected.download("notebook", { ...query, format:"csv" });
  assert.equal(await text(csv.stream), '"company","status"\r\n"Äpfel","new"\r\n');
  app.exec("UPDATE decisions SET status='done'");
  await assert.rejects(read("query", query), { status:409 });
  assert.equal(app.prepare("SELECT principal FROM decisions").get()?.principal, "internal");
});

test("investigation database paths round trip without creating raw files in document mounts", async t => {
  const { db, dir } = await fixture(t);
  const name = "research/Investigations/2027/01/ad-study/scores";
  const result = await db.run({ name, action:"create", statements:[{sql:"CREATE TABLE scores (id INTEGER)"}] }, true);
  assert.ok("revision" in result);
  assert.deepEqual(await db.run({ action:"list" }, false),{databases:["ads",name]});
  assert.ok(!(await readdir(dir)).includes("research"));
  const file = await db.download(name);
  assert.equal(file.filename,"scores.sqlite");
  await (await import("node:stream/consumers")).buffer(file.stream);
  for (const bad of ["research/../scores","research/notes!x/scores","/scores","research/notebook","research//scores"])
    await assert.rejects(db.run({name:bad,action:"create"},true));
  await db.run({action:"delete",name,revision:result.revision},true);
  await db.run({action:"restore",name,revision:null,snapshot:result.revision},true);
  assert.deepEqual(await db.run({ action:"list" }, false),{databases:["ads",name]});
});

test("deleted databases remain discoverable and their schema can be inspected without restoring", async t => {
  const { db, run, revision } = await fixture(t);
  const original = await run("schema");
  const next = await run("write", {revision, statements:[{sql:"ALTER TABLE ads ADD COLUMN score INTEGER"}]});
  assert.ok("revision" in next);
  await run("delete", {revision:next.revision});
  assert.deepEqual(await db.run({action:"list"},false), { databases:[], deleted:["ads"] });
  const result = await run("history");
  assert.ok("snapshots" in result && result.snapshots);
  assert.deepEqual(new Set(result.snapshots.map(s=>s.revision)), new Set([revision,next.revision]));
  assert.ok(result.snapshots.every(s=>s.bytes>0 && Date.parse(s.modified)>0));
  assert.deepEqual(await run("schema",{snapshot:revision}),{...original,readOnly:true});
  await assert.rejects(run("schema"),{status:404});
  await run("restore",{snapshot:revision,revision:null});
  await assert.rejects(run("restore",{snapshot:next.revision,revision:null}),{status:409});
  assert.deepEqual(await run("schema"),original);
  assert.deepEqual(await db.run({action:"list"},false),{databases:["ads"]});
});

test("a broken recovery copy cannot replace live data or allow a destructive change", async t => {
  const { dir, run, revision } = await fixture(t);
  const { writeFile, mkdir } = await import("node:fs/promises");
  const root = join(dir,"history","ads");
  await mkdir(root,{recursive:true});
  await writeFile(join(root,revision),"damaged");
  await assert.rejects(run("schema",{snapshot:revision}),/invalid/);
  await assert.rejects(run("delete",{revision}),/invalid/);
  await assert.rejects(run("restore",{revision,snapshot:revision}),/invalid/);
  const current = await run("schema");
  assert.ok("revision" in current && current.revision === revision);
  const app = databases(dir,{source:join(dir,"ads.sqlite"),fields:{ads:["id"]}});
  await assert.rejects(app.run({action:"schema",name:"ads",snapshot:revision},false),{status:403});
});

test("recovery never follows a linked history directory", async t => {
  const { dir, run, revision } = await fixture(t);
  const { symlink, mkdir } = await import("node:fs/promises");
  const other = join(dir,"unrelated");
  await mkdir(other);
  await symlink(other,join(dir,"history"));
  await assert.rejects(run("delete",{revision}),/Invalid database history/);
  await assert.rejects(run("history"),/Invalid database history/);
  assert.deepEqual(await readdir(other),[]);
});

test("renaming a field preserves data and linked views, with a recoverable original", async t => {
  const { run, revision } = await fixture(t);
  const rename = (field: string) => run("write", { revision, statements: [
    { sql: 'ALTER TABLE advertisers RENAME COLUMN name TO "' + field + '"' },
  ] });
  await assert.rejects(rename("id"));
  const changed = await rename("Company name");
  assert.ok("revision" in changed);
  await assert.rejects(rename("Another name"), {status:409});
  const read = () => run("query", { sql: "SELECT * FROM names ORDER BY 1" });
  const result = await read();
  assert.ok("rows" in result);
  assert.deepEqual(result.columns, ["Company name"]);
  assert.deepEqual(result.rows, [["Berlin"], ["München"]]);
  await run("restore", { revision: changed.revision, snapshot: revision });
  const restored = await read();
  assert.ok("rows" in restored);
  assert.deepEqual(restored.columns, ["name"]);
  assert.deepEqual(restored.rows, result.rows);
});

test("Excel exports full filtered results with literal strings and no executable formulas", async t => {
  const { db, dir, revision } = await fixture(t);
  const { buffer } = await import("node:stream/consumers");
  const { unzipSync, strFromU8 } = await import("fflate");
  const query = { revision, format:"xlsx", params:["=1+1"],
    sql:"WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<800) " +
      "SELECT i, ? AS literal, NULL AS missing, 'Grün <&>' AS place, 9007199254740993 AS id FROM n WHERE i>100 ORDER BY i DESC" };
  const output = await db.download("ads",query);
  assert.equal(output.filename,"ads.xlsx");
  const archive = unzipSync(await buffer(output.stream));
  const xml = strFromU8(archive["xl/worksheets/sheet1.xml"]);
  assert.equal(xml.match(/<row /g)?.length,701);
  assert.match(xml,/<c r="A2"><v>800<\/v>/);
  assert.match(xml,/<c r="A701"><v>101<\/v>/);
  assert.ok(xml.includes("Grün &lt;&amp;&gt;") && xml.includes("=1+1") && !xml.includes("<f>"));
  assert.ok(xml.includes('r="E2" t="inlineStr"') && xml.includes("9007199254740993") && !xml.includes('r="C2"'));
  await assert.rejects(db.download("ads",{ ...query,sql:"SELECT ? AS long",params:["x".repeat(32768)] }),/character limit/);
  assert.deepEqual((await readdir(dir)).filter(f => f.endsWith(".export")),[]);
});

test("read-only projections preserve complete record keys without revealing hidden columns", async t => {
  const { dir } = await fixture(t);
  const { DatabaseSync } = await import("node:sqlite");
  const source = join(dir,"app.sqlite");
  const app = new DatabaseSync(source);
  try {
    app.exec("CREATE TABLE experiments(id TEXT PRIMARY KEY, title TEXT, principal TEXT);" +
      "CREATE TABLE nested(a TEXT,b INTEGER,PRIMARY KEY(b,a));" +
      "CREATE TABLE partial(a TEXT,principal TEXT,PRIMARY KEY(a,principal));" +
      "INSERT INTO partial VALUES ('x','one'),('x','two')");
  } finally {app.close();}
  const view = databases(dir,{source,fields:{experiments:["title","id"],nested:["a","b"],partial:["a"]}});
  const schema = await view.run({action:"schema",name:"notebook"},false);
  assert.doesNotMatch(JSON.stringify(schema),/principal/);
  const {objects} = schema as {objects:{name:string;columns?:{pk:number}[]}[]};
  const key = (table:string)=>objects.find(o=>o.name===table)?.columns?.map(c=>c.pk);
  assert.deepEqual(key("experiments"),[0,1]);
  assert.deepEqual(key("nested"),[2,1]);
  assert.deepEqual(key("partial"),[0]);
});

test("row discovery returns only table and view names and treats search input literally", async t => {
  const { db, run, revision } = await fixture(t);
  assert.deepEqual(await db.findRows("ads", "münch"), ["advertisers", "names"]);
  assert.deepEqual(await db.findRows("ads", "%%"), []);
  assert.deepEqual(await db.findRows("ads", "advertisers"), []);
  await assert.rejects(db.findRows("ads", "Berlin", AbortSignal.abort()), {name:"AbortError"});
  const fields = Array.from({length:110}, (_,i)=>"field"+i+" TEXT");
  await run("write", {revision, statements:[
    {sql:'CREATE TABLE "test""s" (' + fields.join(",") + ')'},
    {sql:'INSERT INTO "test""s"(field109) VALUES (?)', params:["100%_"]},
  ]});
  assert.deepEqual(await db.findRows("ads", "%_"), ['test"s']);
});
