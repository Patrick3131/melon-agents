// Invoke with node --import tsx. Never load the production installation list here.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// A dynamic resolver cannot be invoked safely without an authorized session.
// Check the documented slots and callers here. The installation tests live grants.
export function checkToolCatalog(source, { eve, definition }) {
  const roles = new Set([
    eve.lead?.id ?? "coordinator",
    ...Object.entries(eve.subagents ?? {}).map(([local, role]) => role.id ?? local),
  ]);
  function check(name, tool) {
    assert.ok(tool.description?.trim(), "Missing tool description for " + name);
    for (const role of tool.roleIds ?? [])
      assert.ok(roles.has(role), "Unknown tool caller " + role + " for " + name);
  }
  for (const [slot, tools] of Object.entries(eve.dynamicTools ?? {})) {
    assert.ok(globSync("tools/" + slot + ".{ts,js,mjs,mts}", { cwd: source }).length, "Missing dynamic tool slot " + slot);
    for (const [name, tool] of Object.entries(tools)) check(name, tool);
  }
  for (const [name, tool] of Object.entries(eve.specialistTools ?? {})) check(name, tool);
  for (const tool of definition.capabilities ?? []) check(tool.name, tool);
}

export async function inspect(root, id, mode = "info", stage, command = []) {
  assert.match(id, /^[a-z]+(?:-[a-z0-9]+)*$/);
  const dir = join(root, "agents", id);
  // Build the workspace extension before running `eve info` on a clean checkout.
  if (mode === "info")
    execFileSync(process.execPath, [join(root, "node_modules/eve/bin/eve.js"), "extension", "build"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "inherit"],
    });
  const host = await import(pathToFileURL(join(dir, "host/index.ts")));
  const factory = typeof host.install === "function";
  const entry = factory
    ? host.install(async () => {
        throw Error("No database during inspection");
      })
    : host.installation;
  assert.equal(entry.agent.definition.id, id);
  const mount = entry.agent.eve?.mount;
  assert.ok(mount, "Missing mount for " + id);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  checkToolCatalog(resolve(dir, pkg.eve.extension.source), entry.agent);
  if (entry.access) {
    const session = { id: "unauthenticated", auth: { current: null }, parent: null };
    assert.equal(await entry.access(session), null, "Anonymous access granted by " + id);
  }
  const app = mkdtempSync(join(root, "deployment/.eve-host-"));
  try {
    if (stage) {
      const adapter = await import(pathToFileURL(resolve(root, stage)));
      await adapter.default({ root, app, entry, id, factory });
    }
    const hosted = command.length ? join(root, "apps/backend") : app;
    const run = (cwd, ...args) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            ...(command.length && cwd === hosted ? command : [join(root, "node_modules/eve/bin/eve.js")]),
            ...args,
            "--json",
          ],
          {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "inherit"],
            maxBuffer: 8 * 1024 * 1024,
          },
        ),
      );
    if (mode === "evals") {
      const wrappers = command.length ? [id] : globSync("evals/**/*.eval.ts", { cwd: app });
      const files = globSync("evals/**/*.eval.ts", { cwd: dir });
      if (!files.length && !wrappers.length) return { id, status: "no suite declared" };
      const fixture = existsSync(join(dir, "evals/agent/agent.ts"));
      const target = wrappers.length ? hosted : fixture ? join(dir, "evals") : join(app, "standalone");
      if (!wrappers.length && !fixture) {
        cpSync(join(dir, "standalone"), join(target, "agent"), { recursive: true });
        writeFileSync(
          join(target, "package.json"),
          JSON.stringify({ name: id, type: "module", dependencies: { eve: "*" } }),
        );
        for (const file of ["evals", "examples"])
          cpSync(join(dir, file), join(target, file), { recursive: true });
      }
      assert.ok(existsSync(join(target, "evals/evals.config.ts")), "No runnable eval target for " + id);
      const cases = run(target, "eval", "--list", "--skip-report");
      assert.ok(cases.length, "Empty evaluation suite for " + id);
      return {
        id,
        status: "discovered",
        target: wrappers.length ? "hosted" : fixture ? "fixture" : "standalone",
        cases: cases.map((c) => c.id),
      };
    }
    assert.ok(stage || command.length, "Configure eve.stage or eve.command for host inspection");
    const info = run(hosted, "info");
    assert.equal(info.status, "ready");
    assert.equal(info.diagnostics?.errors, 0);
    for (const role of Object.keys(entry.agent.eve.subagents ?? {}))
      assert.ok(info.subagents.includes(mount + "__" + role), "Missing mounted specialist " + role);
    return { id, mount, status: info.status, diagnostics: info.diagnostics, specialists: info.subagents };
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(
    JSON.stringify(
      await inspect(resolve("."), process.argv[2], process.argv[3], process.argv[4], process.argv.slice(5)),
    ),
  );
