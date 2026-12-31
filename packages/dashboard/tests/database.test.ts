import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { parseRecordKey, recordKey, rowChange, tableQuery } from "../lib/database";

test("the grid binds search text, quotes unusual names and orders ties by the key", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE "order" ("a""b" TEXT, id INTEGER PRIMARY KEY);
      INSERT INTO "order" VALUES ('10%',2),('10%',1),('100',3)`);
    const table = { name:"order", type:"table" as const, references:[], sql:"",
      columns: ['a"b', "id"].map((name, pk) => ({ name, pk, required:0, hidden:0, type:"TEXT" })) };
    const q = tableQuery(table, "%", 'a"b', true);
    assert.deepEqual(db.prepare(q.sql).all(...q.params).map(row => row.id), [1,2]);
    assert.equal(db.prepare(q.countSql).get(...q.params)?.["count(*)"], 2);
    const filter = tableQuery(table, "2", "id", false, "id");
    assert.deepEqual(db.prepare(filter.sql).all(...filter.params).map(row => row.id), [2]);
  } finally { db.close(); }
});

test("row editing binds only changed fields and matches every key component", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE scores(a TEXT,b INTEGER,note TEXT, PRIMARY KEY(a,b)); INSERT INTO scores VALUES ('same',1,'keep')");
    const columns = ["a","b","note"];
    const relation = { name:"scores", type:"table" as const, references:[], sql:"",
      columns: columns.map((name,i) => ({ name, pk:[1,2,0][i], required:0, hidden:0, type:"TEXT" })) };
    const insert = rowChange(relation, columns, null, new Map([["a","same"],["b","2"],["note","first"]]));
    db.prepare(insert.sql).run(...insert.params);
    const update = rowChange(relation, columns, ["same",2,"first"], new Map([["a","forbidden"],["note",null]]));
    db.prepare(update.sql).run(...update.params);
    assert.deepEqual(db.prepare("SELECT * FROM scores ORDER BY b").all().map(row => Object.values(row)),
      [["same",1,"keep"],["same",2,null]]);
    assert.throws(() => rowChange({ ...relation, type:"view" }, columns, null, new Map()));
  } finally { db.close(); }
});

test("linked records, counts and exports use the exact company key even with extra search terms", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE decisions (company TEXT, status TEXT); INSERT INTO decisions VALUES ('acme','old'),('acme','new'),('acme2','new')");
    const relation = { name:"decisions", type:"table" as const, references:[], sql:"",
      columns: ["company","status"].map(name => ({ name, pk:0, required:0, hidden:0, type:"TEXT" })) };
    const q = tableQuery(relation, "new", "", false, "", {field:"company",value:"acme"});
    assert.deepEqual(db.prepare(q.sql).all(...q.params).map(row => row.company), ["acme"]);
    assert.equal(db.prepare(q.countSql).get(...q.params)?.["count(*)"],1);
    assert.throws(() => tableQuery(relation, "", "", false, "", {field:"secret",value:"acme"}));
  } finally { db.close(); }
});

test("record links retain every primary key component across inserts and reject stale keys", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE scores(a TEXT,b INTEGER,note TEXT, PRIMARY KEY(b,a))");
    const columns = ["a","b","note"];
    const relation = { name:"scores", type:"table" as const, references:[], sql:"",
      columns: columns.map((name,i) => ({ name, pk:[2,1,0][i], required:0, hidden:0, type:"TEXT" })) };
    const value = "O’Reilly & Co / #1 ? 東京";
    const key = recordKey(relation,columns,[value,7,"do not include"]);
    assert.ok(key && !key.includes("do not include"));
    const url = new URL("https://example.test/workspace");
    url.searchParams.set("row",key);
    const parsed = parseRecordKey(relation,new URL(url.href).searchParams.get("row")!);
    assert.deepEqual(parsed,[["b",7],["a",value]]);
    const insert = db.prepare("INSERT INTO scores VALUES (?,?,?)");
    insert.run(value,7,"wanted");
    insert.run(value,1,"other");
    insert.run("other",7,"other");
    const query = tableQuery(relation,"","note",true,"",undefined,parsed);
    assert.deepEqual(db.prepare(query.sql).all(...query.params).map(r=>r.note),["wanted"]);
    assert.equal(db.prepare(query.countSql).get(...query.params)?.["count(*)"],1);
    for (const raw of ["", "[]","oops",'[["b",7]]','[["x",7],["a","value"]]','[["b",7],["a",{}]]'])
      assert.equal(parseRecordKey(relation,raw),undefined);
    assert.equal(recordKey(relation,columns,[null,1,""]),undefined);
    assert.equal(recordKey({...relation,type:"view"},columns,[value,1,""]),undefined);
  } finally {db.close();}
});
