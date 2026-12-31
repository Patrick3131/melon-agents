import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Installation } from "@melon/agent-runtime/host";

const dir = mkdtempSync(join(tmpdir(),"table-finder-"));
process.env.MELON_WORLD="local";
process.env.MELON_WORKBENCH="local";
process.env.WORKFLOW_LOCAL_DATA_DIR=dir;
after(()=>rmSync(dir,{recursive:true,force:true}));
const {searchTables}=await import("../../apps/backend/src/workspace/search-tables");
const {databaseScope,workspaceDatabases}=await import("../../apps/backend/src/workspace/databases");
let allowed=true;
const source=join(dir,"notebook.sqlite");
function member(id:string) {
  return {agent:{definition:{id,name:id,groups:["Lab"]}},sharedWorkspace:{
    id:"shared",audience:"Lab",label:"Team",databaseScope:"research",
    knowledge:[{id:"research",access:()=>allowed?"read":undefined}],
    attachedDatabases:[{id:"notebook",label:"Research",folder:"research",fields:{runs:["angle"]},
      tables:[{name:"runs",label:"Experiments"}],source:()=>source}],
  }} as unknown as Installation;
}
const entries=[member("writer"),member("analyst")];
const origin="http://localhost:3211";
function search(search:string, cursor="0:0", team="Lab", signal?:AbortSignal) {
  return searchTables(new Request(origin+"/api/workspaces/analyst?"+new URLSearchParams({team,search,cursor}),
    {headers:{origin,"x-melon-workbench":"dashboard"},signal}),entries);
}

test("connected metadata respects grants, team and cancellation without reading live rows",async()=>{
  assert.deepEqual((await search("experiments")).tables,[]);
  writeFileSync(source,"metadata only");
  assert.equal((await search("experiments")).tables[0]?.table,"runs");
  assert.deepEqual((await search("angle")).tables.map(hit=>hit.field),["angle"]);
  assert.deepEqual((await search("angle","0:0","Directory")).tables,[]);
  allowed=false;
  assert.deepEqual((await search("angle")).tables,[]);
  allowed=true;

  await assert.rejects(search("angle","0:0","Lab",AbortSignal.abort()),{name:"AbortError"});
  await assert.rejects(search("angle","bad"));
});

test("shared schemas paginate within one database and across databases without returning SQL or row values",async()=>{
  const db=workspaceDatabases(databaseScope("writer",entries[0].sharedWorkspace)!);
  const statements=Array.from({length:53},(_,i)=>({sql:"CREATE TABLE result_"+i+"(priority TEXT)"}));
  statements.push({sql:"INSERT INTO result_0 VALUES ('unpublished')"});
  await db.run({action:"create",name:"scores",statements},true);
  for (const name of ["trial1","trial2","trial3","trial4"])
    await db.run({action:"create",name,statements:[statements[0]]},true);
  const hits=[];
  let cursor:string|undefined;
  do {
    const page=await search("priority",cursor);
    assert.deepEqual(page.unavailable,[]);
    hits.push(...page.tables);
    cursor=page.next;
    assert.ok(hits.length<=57);
  } while (cursor);
  assert.equal(new Set(hits.map(hit=>hit.database+"/"+hit.table)).size,57);
  assert.ok(hits.every(hit=>hit.field==="priority" && hit.agent==="analyst"));
  assert.doesNotMatch(JSON.stringify(hits),/CREATE TABLE|unpublished|\.read/);
  assert.deepEqual((await search("unpublished")).tables,[]);
  assert.equal((await search("scores")).tables[0]?.database,"scores");
});
