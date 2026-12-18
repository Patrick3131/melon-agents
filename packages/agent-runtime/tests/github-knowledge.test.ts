import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { packTar } from "modern-tar";
import { githubKnowledge } from "../workspace/github";

test("whole repository refresh replaces deleted files, rejects traversal and respects revoked access", async t => {
  const dir = await mkdtemp(join(tmpdir(), "knowledge-"));
  const path = process.env.PATH;
  t.after(async () => {
    process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.PATH = dir + ":" + path;
  const source = githubKnowledge({
    repository: "fixture/handbook", branch: "main", directory: () => join(dir, "snapshot"),
  });
  async function publish(version: string, name: string) {
    const revision = version.repeat(40);
    const archive = gzipSync(await packTar([
      { header: { name: "repo/" + name, size: 1, type: "file" }, body: Buffer.from(version) },
      { header: { name: "repo/link", size: 0, type: "symlink", linkname: "/etc/passwd" } },
    ]));
    await writeFile(join(dir, "repo.tgz"), archive);
    await writeFile(join(dir, "gh"), `#!/bin/sh
cd "$(dirname "$0")"
case "$4" in
  repos/fixture/handbook/git/ref/heads/main) echo '{"object":{"sha":"${revision}"}}' ;;
  repos/fixture/handbook/tarball/${revision}) cat repo.tgz ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  }
  await publish("a", "old.md");
  const [first, second] = await Promise.all([source.open(), source.open()]);
  assert.deepEqual(first, second);
  assert.deepEqual(await readdir(first.root), ["old.md"]);
  const rechecked = await source.sync();
  assert.equal(rechecked.root, first.root);
  await publish("b", "new/nested.json");
  assert.equal((await source.open()).revision, first.revision);
  let now = Date.parse(rechecked.syncedAt) + 15 * 60 * 1000 - 1;
  t.mock.method(Date, "now", () => now);
  assert.equal((await source.open()).revision, first.revision);
  now += 1;
  const changed = await source.open();
  assert.equal(await readFile(join(changed.root, "new/nested.json"), "utf8"), "b");
  assert.deepEqual(await readdir(changed.root), ["new"]);
  assert.equal(await readFile(join(first.root, "old.md"), "utf8"), "a");
  await publish("d", "updated.md");
  const latest = await source.sync();
  await assert.rejects(readdir(first.root));
  assert.deepEqual(await readdir(changed.root), ["new"]);
  await publish("c", "../outside");
  assert.equal((await source.sync()).stale, true);
  await assert.rejects(readFile(join(dir, "snapshot/outside")));
  await writeFile(join(dir, "gh"), "#!/bin/sh\necho 'HTTP 503' >&2\nexit 1\n");
  assert.equal((await source.sync()).revision, latest.revision);
  await writeFile(join(dir, "gh"), "#!/bin/sh\necho 'HTTP 403' >&2\nexit 1\n");
  await assert.rejects(source.sync(), /no longer accessible/);
  await assert.rejects(source.open());
});
