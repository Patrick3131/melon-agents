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
