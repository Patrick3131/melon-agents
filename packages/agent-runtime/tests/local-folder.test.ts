import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openLocalFolder } from "@melon/agent-runtime/document-root";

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
