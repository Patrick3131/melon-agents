import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bash, InMemoryFs } from "just-bash";
import { mountDocuments, withDocuments } from "@melon/agent-runtime/document-mount";

test("reused sandbox runs current shell, Python and JavaScript sources against only the active mounts", async t => {
  const root = await mkdtemp(join(tmpdir(), "workspace-scripts-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const files = join(root, "files");
  const source = join(root, "source");
  await mkdir(source);
  await mkdir(files);
  await writeFile(join(source, "data.csv"), "A\nA\nB\n");
  const fs = await mountDocuments({
    justBash: await import("just-bash"), defaultFilesystem: new InMemoryFs(),
    resolveProjectPath: path => path, storagePath: root,
  });
  const shell = new Bash({ fs, cwd: "/workspace", python: true, javascript: true });
  const sources = [{ id: "research", root: source, writable: false }];
  const run = (command: string, mounts = sources) =>
    withDocuments(files, () => shell.exec(command), mounts);
  const input = "/workspace/knowledge/research/data.csv";
  const output = "/workspace/documents/result.txt";
  for (const [command, name, script, denied] of [
    ["bash", "analyze.sh", 'sort -u '+input+' | wc -l > '+output, 'echo overwrite > '+input],
    ["python3", "analyze.py", 'import csv\nwith open("'+input+'") as f:\n    rows = {r[0] for r in csv.reader(f)}\nopen("'+output+'","w").write(str(len(rows)))', 'open("'+input+'","w").write("overwrite")'],
    ["js-exec", "analyze.js", 'const fs=require("fs"); const rows=fs.readFileSync("'+input+'","utf8").trim().split("\\n"); fs.writeFileSync("'+output+'",String(new Set(rows).size))', 'require("fs").writeFileSync("'+input+'","overwrite")'],
  ]) {
    const file = join(files, name);
    const execute = () => run(command + " /workspace/documents/" + name);
    await writeFile(file, script);
    const result = await execute();
    assert.equal(result.exitCode, 0, command + ": " + result.stderr);
    assert.equal((await readFile(join(files, "result.txt"), "utf8")).trim(), "2");
    await rm(join(files, "result.txt"));
    await writeFile(file, denied);
    assert.notEqual((await execute()).exitCode, 0, command);
    assert.equal(await readFile(join(source, "data.csv"), "utf8"), "A\nA\nB\n");
    if (command !== "bash") {
      await writeFile(file, script);
      assert.notEqual((await run(command + " /workspace/documents/" + name, [])).exitCode, 0);
    }
  }
  const sqlite = await run("sqlite3 :memory: 'select 1;'");
  assert.equal(sqlite.stdout.trim(), "1", sqlite.stderr);
});

test("the shell attributes completed writes, preserves replaced text and stores only current script metadata",async t=>{
  const root=await mkdtemp(join(tmpdir(),"observed-edits-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  process.env.WORKFLOW_LOCAL_DATA_DIR=root;
  process.env.MELON_WORLD="local";
  const {DatabaseSync}=await import("node:sqlite");
  const previous = new DatabaseSync(join(root,"workbench.sqlite"));
  previous.exec(`CREATE TABLE melon_script_authors (
    scope TEXT NOT NULL, path TEXT NOT NULL, digest TEXT NOT NULL, author TEXT NOT NULL,
    PRIMARY KEY(scope,path)
  );
  INSERT INTO melon_script_authors VALUES ('old','old.py','hash','Prior author');
  CREATE TABLE melon_file_edits (
    position INTEGER PRIMARY KEY, event TEXT UNIQUE NOT NULL, scope TEXT NOT NULL, asset TEXT NOT NULL,
    path TEXT NOT NULL, author TEXT NOT NULL, saved TEXT NOT NULL, digest TEXT NOT NULL,
    body TEXT NOT NULL, pending INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'edit'
  );
  INSERT INTO melon_file_edits VALUES (1,'old','old','old','old.md','Prior author','then','hash','Prior notes',0,'edit');`);
  previous.close();
  const {observeWrites}=await import("../../apps/backend/src/workspace/observed");
  const {documents}=await import("../../apps/backend/src/workspace/documents");
  const {scriptAuthor}=await import("../../apps/backend/src/workspace/timeline");
  const {sql}=await import("../../apps/backend/src/store");
  const [prior] = await sql("SELECT * FROM melon_file_edits WHERE event='old'");
  assert.equal(prior.body,"Prior notes");
  assert.equal(prior.conversation,null);
  assert.equal((await sql("SELECT * FROM melon_script_authors WHERE path='old.py'"))[0].author,"Prior author");
  const folder=join(root,"research");
  await mkdir(folder);
  await writeFile(join(folder,"note.md"),"Original");
  const store=documents(async()=>({author:"dashboard",agent:"reviewer",audience:"members",writable:true,collectionRoot:folder}));
  const fs=await mountDocuments({justBash:await import("just-bash"),defaultFilesystem:new InMemoryFs(),
    resolveProjectPath:p=>p,storagePath:root});
  const shell=new Bash({fs,cwd:"/workspace",python:true});
  async function run(command:string,actor="Writer") {
    const writes=observeWrites(actor,async()=>({conversation:"chat-"+actor,turn:"turn-1",folder:"research"}));
    return withDocuments(join(root,"files"),async()=>{
      try { return await shell.exec("cd /workspace/knowledge/research && "+command); }
      finally {await writes.flush();}
    },[{id:"research",root:folder,writable:true}],true,writes.observe);
  }
  const created=await run("echo First > note.md; echo Next >> note.md; echo 'print(12)' > score.py; python3 score.py > report.tmp; mv report.tmp report.txt");
  assert.equal(created.exitCode,0,created.stderr);
  const rows=await store.edits("note.md") as {author:string;event:string}[];
  assert.deepEqual(rows.map(row=>row.author),["Writer","Unknown"]);
  assert.deepEqual(await store.edits("note.md",0,rows[1].event),{body:"Original"});
  assert.equal(((await store.edits("report.txt")) as {author:string}[])[0].author,"Writer");
  const first=await store.read("score.py");
  assert.equal(await scriptAuthor(folder,"score.py",first.revision),"Writer");
  await run("echo 'print(18)' > score.py; rm note.md","Researcher");
  assert.equal(await scriptAuthor(folder,"score.py",first.revision),undefined);
  assert.equal(await scriptAuthor(folder,"score.py",(await store.read("score.py")).revision),"Researcher");
  assert.equal((await sql("SELECT * FROM melon_script_authors WHERE path='score.py'")).length,1);
  const [script]=await sql("SELECT * FROM melon_script_authors WHERE path='score.py'");
  assert.equal(script.conversation,"chat-Researcher");
  assert.equal(script.source_turn,"turn-1");
  assert.equal(script.source_folder,"research");
  assert.deepEqual((await sql("SELECT conversation FROM melon_file_edits WHERE path='note.md' ORDER BY position"))
    .map(row=>row.conversation),[null,"chat-Writer","chat-Researcher"]);
  const latest=await store.read("score.py");
  await store.save({path:"score.py",parent:latest.revision,body:"print(33)"});
  assert.equal((await sql("SELECT conversation FROM melon_script_authors WHERE path='score.py'"))[0].conversation,null);
  assert.equal((await sql("SELECT * FROM melon_file_edits WHERE path='score.py'")).length,0);
  assert.equal((await sql("SELECT * FROM melon_file_edits WHERE kind='trash' AND author='Researcher'")).length,1);
});
