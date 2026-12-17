// Bundle tracked sources only. A developer's history and local configuration
// must never become part of the application package.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = dir => JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const { dependencies } = read(import.meta.dirname);
for (const app of ["backend", "dashboard"]) {
  const pkg = read(join(root, "apps", app));
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (name !== "@melon/installation") assert.equal(dependencies[name], version, "Update host dependency " + name);
  }
}
const files = execFileSync("git", ["ls-files", "-z", "--", "apps", "scripts/agents/stage-check.mjs",
  "tsconfig.base.json"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const source = join(import.meta.dirname, "source");
rmSync(source, { recursive: true, force: true });
for (const path of files) {
  const target = join(source, path);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(root, path), target);
}
