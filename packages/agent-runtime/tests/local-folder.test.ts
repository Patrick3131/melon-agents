import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openLocalFolder, openMarkdownSnapshot } from "@melon/agent-runtime/document-root";

test("local folder defaults survive competing initializations and preserve operator edits", async t => {
  const temp = await mkdtemp(join(tmpdir(), "shared-folder-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, "guides");
  const open = () => openLocalFolder(root, { "notes.md": "Initial notes" });
  await Promise.all([open(), open()]);
  const path = join(root, "notes.md");
  assert.equal(await readFile(path, "utf8"), "Initial notes");
  await writeFile(path, "Operator edit");
  await open();
  assert.equal(await readFile(path, "utf8"), "Operator edit");
  await assert.rejects(openLocalFolder(root, { "../outside.md": "test" }), /Invalid initial file name/);
});

test("snapshot publication is atomic, confined and stable across refreshes", async t => {
  const root = await mkdtemp(join(tmpdir(), "knowledge-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  const files = {"project.md":"Guide","assets/cv.md":"Revision 1"};
  const [a,b] = await Promise.all([openMarkdownSnapshot(root,files),openMarkdownSnapshot(root,files)]);
  assert.deepEqual(a,b);
  const changed = await openMarkdownSnapshot(root,{"project.md":"Guide"});
  assert.notEqual(a.root,changed.root);
  await assert.rejects(readFile(join(changed.root,"assets/cv.md")), {code:"ENOENT"});
  assert.equal(await readFile(join(a.root,"assets/cv.md"),"utf8"),"Revision 1");
  await assert.rejects(openMarkdownSnapshot(root,{"../outside.md":"x"}),/Invalid/);
});
