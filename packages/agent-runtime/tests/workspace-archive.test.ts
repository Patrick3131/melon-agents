import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, readFile, readdir, writeFile } from "node:fs/promises";
import { strToU8, zipSync, unzipSync } from "fflate";
import { writeArchive, restoreArchive } from "../workspace/archive";
import { databases } from "../workspace/sqlite/index";

async function setup(t:import("node:test").TestContext) {
  const root=await mkdtemp(join(tmpdir(),"portable-data-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return {root, archive:join(root,"investigation.zip"), target:join(root,"fresh")};
}
const item=(path:string,body:string)=>({path,open:async function*(){yield Buffer.from(body);}});
async function* entries() {
  yield item("files/plan.md","Inspect evidence");
  yield item("files/evidence/Äpfel.csv","001,Grün");
  yield item("support/scripts/research/score.py","print(42)");
  yield item("support/AGENTS.md","Guide");
}

test("complete investigation opens in a fresh directory with original evidence, support and a pinned SQLite file",async t=>{
  const {root,archive,target}=await setup(t);
  const db=databases(join(root,"managed"));
  const created=await db.run({name:"ads",action:"create",statements:[
    {sql:"CREATE TABLE scores(id INTEGER PRIMARY KEY, score REAL)"},
    {sql:"CREATE INDEX by_score ON scores(score)"},
    {sql:"CREATE VIEW high AS SELECT * FROM scores WHERE score>=10"},
    {sql:"INSERT INTO scores VALUES(1,11.5)"},
  ]},true);
  assert.ok("revision" in created);
  const revision=created.revision;
  async function* all() {
    yield* entries();
    yield {path:"files/data.sqlite",open:async()=>{
      const snapshot=await db.download("ads");
      await db.run({name:"ads",action:"write",revision,statements:[{sql:"DELETE FROM scores"}]},true);
      return snapshot.stream;
    }};
  }
  const manifest=await writeArchive(archive,all(),["External CRM"]);
  assert.deepEqual(await restoreArchive(archive,target),manifest);
  assert.equal(await readFile(join(target,"files/evidence/Äpfel.csv"),"utf8"),"001,Grün");
  assert.equal(await readFile(join(target,"support/scripts/research/score.py"),"utf8"),"print(42)");
  const fresh=new DatabaseSync(join(target,"files/data.sqlite"),{readOnly:true});
  try {
    assert.equal(fresh.prepare("SELECT score FROM high").get()?.score,11.5);
    assert.equal(fresh.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='by_score'").get()?.n,1);
  } finally {fresh.close();}
  await assert.rejects(restoreArchive(archive,target),/new restore directory/);
});

test("reject corrupt archives, traversal, extra members, aliases and invalid databases before publishing",async t=>{
  const {root,archive,target}=await setup(t);
  await writeArchive(archive,entries());
  const members=unzipSync(await readFile(archive));
  for (const bad of ["files/../outside","/absolute","files/plan.md","files/PLAN.md","files/plan.md/child","files/unlisted","files/db.sqlite-wal"]) {
    await writeFile(archive,zipSync({...members,[bad]:strToU8("tampered")}));
    await assert.rejects(restoreArchive(archive,target));
    assert.deepEqual(await readdir(root),["investigation.zip"]);
  }
  async function* malformed(){yield item("files/invalid.sqlite","invalid");}
  const bad=join(root,"bad.zip");
  await writeArchive(bad,malformed());
  await assert.rejects(restoreArchive(bad,target),/Invalid SQLite/);
  const abort=AbortSignal.abort();
  await assert.rejects(writeArchive(join(root,"partial"),entries(),[],abort),{name:"AbortError"});
  assert.deepEqual((await readdir(root)).sort(),["bad.zip","investigation.zip"]);
});
