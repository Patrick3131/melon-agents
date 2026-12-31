import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { importStatements, importTarget, previewImport } from "../lib/table-import";

function imported<T>(file:string, text:string, check:(db:DatabaseSync)=>T) {
  const db = new DatabaseSync(":memory:");
  try {
    const statements = importStatements("records",previewImport(file,text));
    for (const {sql,params} of statements) db.prepare(sql).run(...params);
    assert.throws(() => db.prepare(statements[0].sql).run(),/already exists/);
    return check(db);
  } finally { db.close(); }
}

test("place investigation imports alongside their source and avoid path escapes", () => {
  assert.deepEqual(importTarget("research","Investigations/2027/01/ads-de/Top 25.csv"),
    {prefix:"research/Investigations/2027/01/ads-de/",table:"top_25"});
  assert.deepEqual(importTarget("research","../01.json"),{prefix:"",table:"records"});
});

test("CSV binds identifiers, embedded quotes and formula strings across batches", () => {
  const text = ['record_id,"a""b",formula', ...Array(1050).fill('001,"München, DE",=A1')].join("\r\n");
  imported("test.csv",text,db => {
    const rows = db.prepare("SELECT * FROM records ORDER BY _record_id").all();
    assert.equal(rows.length,1050);
    assert.deepEqual({...rows.at(-1)}, {_record_id:1050,record_id:"001",'a"b':"München, DE",formula:"=A1"});
  });
});

test("JSON object and sparse record arrays preserve nulls, numeric fields and nested data", () => {
  imported("data.json",JSON.stringify([{id:1,url:"https://site",score:1.75,more:["a:b"],mixed:"001"},
    {id:2,score:null,mixed:2}]),db => {
    assert.deepEqual(db.prepare("SELECT * FROM records").all().map(row=>({...row})),[
      {record_id:1,id:1,url:"https://site",score:1.75,more:'["a:b"]',mixed:"001"},
      {record_id:2,id:2,url:null,score:null,more:null,mixed:2},
    ]);
  });
  assert.deepEqual(previewImport("one.json",'{"__proto__":"ok","enabled":true}').rows,[["ok","true"]]);
});

test("reject ambiguous, malformed or lossy inputs before writing", () => {
  for (const text of ['{"a":1,"a":2}', '{"a":{"x":1,"x":2}}', '[null]', '[]','{"id":9007199254740993}'])
    assert.throws(() => previewImport("bad.json",text));
  for (const text of ["x,X\n1,2","a,b\n1","a,\n1,2","x\n","x\nabc\0"])
    assert.throws(() => previewImport("bad.csv",text));
  for (const table of ["sqlite_schema","table;","a/b"])
    assert.throws(() => importStatements(table,previewImport("ok.csv","a\n1")));
});
