// Install the exact paired npm artifacts in an independent local consumer.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  constants,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

if (!process.argv[2]) throw Error("Pass the consumer checkout path.");
const cwd = resolve(process.argv[2]);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const root = read(join(cwd, "package.json"));
const app = read(join(cwd, "apps/dashboard/package.json"));
const packages = ["agent-contract", "dashboard"];
for (const name of packages) {
  const id = "@melon/" + name;
  assert.ok(root.dependencies?.[id]?.startsWith("file:vendor/"), "Expected a vendored " + id);
  assert.ok(app.dependencies?.[id], "Expected apps/dashboard to depend on " + id);
}
const staging = mkdtempSync(join(tmpdir(), "dashboard-pack-"));
try {
  const artifacts = packages.map((name) => {
    const [info] = JSON.parse(
      execFileSync(
        "npm",
        ["pack", join(import.meta.dirname, "../..", name), "--json", "--pack-destination", staging],
        { encoding: "utf8" },
      ),
    );
    const file = join(cwd, "vendor", info.filename);
    const source = join(staging, info.filename);
    if (!existsSync(file)) copyFileSync(source, file, constants.COPYFILE_EXCL);
    const digest =
      "sha512-" +
      createHash("sha512").update(readFileSync(file)).digest("base64");
    assert.equal(
      digest,
      info.integrity,
      "Version already released with different contents. Bump " + info.name,
    );
    root.dependencies[info.name] = "file:vendor/" + info.filename;
    app.dependencies[info.name] = info.version;
    return info;
  });
  for (const [file, data] of [
    ["package.json", root],
    ["apps/dashboard/package.json", app],
  ])
    writeFileSync(join(cwd, file), JSON.stringify(data, null, 2) + "\n");
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefer-offline",
    ],
    { cwd, stdio: "inherit" },
  );
  const lock = read(join(cwd, "package-lock.json"));
  for (const info of artifacts) {
    const path = "node_modules/" + info.name;
    assert.equal(lock.packages[path].integrity, info.integrity);
    assert.equal(read(join(cwd, path, "package.json")).version, info.version);
    console.log("Verified", info.name, info.version);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
