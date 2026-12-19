// Disposable consumer with no deployment registry, sibling workspaces or prebuilt extensions.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

assert.ok(process.argv.length > 2, "Supply at least one agent ID");
for (const id of process.argv.slice(2)) {
  assert.match(id, /^[a-z]+(?:-[a-z0-9]+)*$/);
  const root = mkdtempSync(join(tmpdir(), "isolated-mount-"));
  try {
    mkdirSync(join(root, "deployment"));
    mkdirSync(join(root, "node_modules/@melon"), { recursive: true });
    for (const dir of readdirSync("node_modules")) {
      if (dir !== "@melon" && !dir.startsWith("."))
        symlinkSync(resolve("node_modules", dir), join(root, "node_modules", dir), "dir");
    }
    // Include declared companion packages without making every agent available.
    const { dependencies } = JSON.parse(readFileSync(join("agents", id, "package.json"), "utf8"));
    const companions = readdirSync("agents").filter(name => dependencies?.["@melon/" + name]);
    const workspaces = [
      ...companions.map(name => "agents/" + name),
      "apps/backend",
      "packages/agent-contract",
      "packages/agent-runtime",
      "packages/tool-providers",
      "agents/" + id,
    ];
    for (const path of [
      ...workspaces,
      "package.json",
      "tsconfig.base.json",
      "scripts/agents/stage-check.mjs",
      "packages/agent-standards/runner/inspect.mjs",
    ])
      cpSync(path, join(root, path), {
        recursive: true,
        filter: (p) => !["dist", "node_modules", ".output", ".eve", ".turbo", ".env"].includes(basename(p)),
      });
    for (const dir of workspaces)
      symlinkSync(join(root, dir), join(root, "node_modules/@melon", basename(dir)), "dir");
    const result = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "packages/agent-standards/runner/inspect.mjs",
        id,
        "info",
        "scripts/agents/stage-check.mjs",
      ],
      {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        env: { PATH: process.env.PATH, HOME: root },
      },
    );
    assert.equal(JSON.parse(result).status, "ready");
    console.log(result.trim());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
