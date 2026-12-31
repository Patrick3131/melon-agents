import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { emptySessionView, foldEvents, type ReceivedEvent } from "eve/events";
import { workspaceFolders, type Installation } from "@melon/agent-runtime/host";

test("fresh installations share active work and history only inside their table scope", async t => {
  const root = await mkdtemp(join(tmpdir(),"default-assignments-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  process.env.WORKFLOW_LOCAL_DATA_DIR = root;
  const { assignmentDefaults } = await import("../src/workspace/assignments");
  function entry(id:string,databaseScope?:string | false) {
    return {
      agent:{definition:{id,name:id},eve:{mount:id}},
      sharedWorkspace:{id:"shared",label:"Team",audience:"members",databaseScope},
      access:()=>null,
    } as unknown as Installation;
  }
  const entries = [entry("writer","one"),entry("reader","one"),entry("other"),entry("disabled",false)];
  const host = assignmentDefaults(entries);
  const [writer,reader,other,disabled] = host.installations;
  assert.equal(workspaceFolders(writer,"local")?.[0]?.singleFile,"coordination.json");
  assert.deepEqual(workspaceFolders(writer,"private"),[]);
  const collection = (entry:Installation) => workspaceFolders(entry)?.[0].collection?.id;
  assert.equal(collection(writer),collection(reader));
  assert.notEqual(collection(writer),collection(other));
  assert.equal(disabled,entries[3]);
  assert.deepEqual(assignmentDefaults(host.installations).installations,host.installations);
  const active = async (item:Installation) => {
    const view = await item.sharedWorkspace!.knowledge![0].open();
    assert.ok("root" in view);
    return JSON.parse(await readFile(join(view.root,"coordination.json"),"utf8")).active;
  };
  let granted = false;
  const hook = host.hooks(async () => granted ? {agent:"writer",audience:"members",author:"owner",writable:true} : null);
  const session = {id:"one-chat",auth:{current:{attributes:{melonMount:"writer"}}}};
  const events: ReceivedEvent[] = [];
  async function send(type:string,data:object,notify=true) {
    const event = {type,data,meta:{at:new Date().toISOString(),position:{line:events.length,index:0},endOfLine:true}};
    events.push(event);
    const handler = Reflect.get(hook.events!,type);
    if (notify && handler) await handler(event,{session,view:foldEvents(emptySessionView(),events)});
  }
  await send("turn.started",{turnId:"t"});
  await send("call.requested",{owner:{turnId:"t"},callId:"a",capability:{kind:"agent",name:"writer__reviewer"},input:{message:"Private brief"}});
  await send("call.started",{callId:"a"});
  assert.deepEqual(await active(writer),[]);
  // A new authorized turn must not publish the prior denied turn.
  await send("turn.settled",{turnId:"t",outcome:"cancelled"});
  granted = true;
  await send("turn.started",{turnId:"u"});
  await send("call.requested",{owner:{turnId:"u"},callId:"b",capability:{kind:"agent",name:"writer__expert"},input:{message:"Private task"}});
  await send("call.started",{callId:"b"});
  const rows = await active(reader);
  assert.deepEqual(rows.map((r:{actor:string})=>r.actor),["Expert"]);
  assert.deepEqual(await active(other),[]);
  await send("call.settled",{callId:"b",outcome:"completed",output:"Private response"});
  await send("turn.settled",{turnId:"u",outcome:"completed"});
  assert.deepEqual(await active(writer),[]);
  const db = new DatabaseSync(reader.sharedWorkspace!.attachedDatabases![0].source()!,{readOnly:true});
  try {
    const history = db.prepare("SELECT * FROM history").all();
    assert.deepEqual(history.map(r=>[r.parent,r.actor,r.status]),[["writer","Expert","completed"]]);
    assert.doesNotMatch(JSON.stringify(history),/Private|one-chat/);
    // A restart lost both hooks. No subsequent chat should be necessary.
    await send("turn.started",{turnId:"v"});
    await send("call.requested",{owner:{turnId:"v"},callId:"c",capability:{kind:"agent",name:"writer__reviewer"},input:{message:"Private work"}});
    await send("call.started",{callId:"c"});
    await send("call.settled",{callId:"c",outcome:"completed",output:"Private response"},false);
    await send("turn.settled",{turnId:"v",outcome:"completed"},false);
    const restarted=assignmentDefaults(entries).installations[1];
    assert.equal((await active(restarted)).length,1);
    const source=restarted.sharedWorkspace!.knowledge![0];
    let reads=0;
    for (let i=0;i<2;i++) await source.recover!(async id=>{
      reads++;
      assert.equal(id,session.id);
      return foldEvents(emptySessionView(),events);
    });
    assert.equal(reads,1);
    assert.deepEqual(await active(restarted),[]);
    assert.deepEqual(db.prepare("SELECT actor,status FROM history ORDER BY actor").all().map(row=>[row.actor,row.status]),
      [["Expert","completed"],["Reviewer","completed"]]);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pending_turns").get()?.n,0);
    // A newer projection wins if it arrives during recovery.
    await send("turn.started",{turnId:"w"});
    await send("call.requested",{owner:{turnId:"w"},callId:"d",capability:{kind:"agent",name:"writer__editor"}});
    await send("call.started",{callId:"d"});
    await source.recover!(async ()=>{
      await send("call.settled",{callId:"d",outcome:"cancelled"});
      await send("turn.settled",{turnId:"w",outcome:"cancelled"});
      await send("turn.started",{turnId:"x"});
      await send("call.requested",{owner:{turnId:"x"},callId:"e",capability:{kind:"agent",name:"writer__current"}});
      await send("call.started",{callId:"e"});
      return foldEvents(emptySessionView(),events);
    });
    assert.deepEqual((await active(reader)).map((r:{actor:string})=>r.actor),["Current"]);
    await source.recover!(async ()=>{ throw Error("History offline"); });
    assert.equal((await active(reader)).length,1);
  } finally {db.close();}
});
