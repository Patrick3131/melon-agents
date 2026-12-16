import ts from "typescript";
import assert from "node:assert/strict";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { stageApp } from "../../apps/backend/scripts/stage";
import { installations } from "../../apps/backend/src/installation";
import { agentViews } from "../agent-views.config";

const root = resolve(import.meta.dirname, "../..");
const ids = installations.map(entry => entry.agent.definition.id);

const workspaces = [
  ...globSync("agents/*/package.json", { cwd: root }).map(path => dirname(path)),
  ...JSON.parse(readFileSync(join(root, "package.json"), "utf8")).workspaces
    .filter((name: string) => name.startsWith("packages/")),
  "apps/backend", "apps/dashboard",
].map((folder: string) => ({
  folder, ...JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8")),
}));

function checkImport(folder: string, file: string, specifier: string) {
  const relativePath = specifier.startsWith(".");
  const target = relativePath ? relative(root, resolve(root, folder, dirname(file), specifier)).split(sep).join("/") : "";
  const dep = workspaces.find(w => relativePath
    ? target === w.folder || target.startsWith(w.folder + "/")
    : specifier === w.name || specifier.startsWith(w.name + "/"));
  if (!dep || dep.folder === folder) return;
  const message = folder + "/" + file + " imports " + specifier;
  assert.ok(!dep.folder.startsWith("agents/"), message);
  assert.ok(!relativePath, message + " outside public exports");
  if (dep.exports && file !== "package.json") assert.ok(Object.hasOwn(dep.exports, "." + specifier.slice(dep.name.length)), message);
  if (folder.startsWith("packages/")) {
    const allowed = folder === "packages/agent-runtime" ? ["@melon/agent-contract", "@melon/tool-providers"]
      : folder === "packages/dashboard" ? ["@melon/agent-contract"] : [];
    assert.ok(allowed.includes(dep.name), message);
  }
}

function checkToolOwner(path: string, source: string) {
  if (!source.includes("eve/tools")) return;
  if (/^packages\/(agent-runtime|tool-providers)\//.test(path)) return;
  if (/^(agents\/[^/]+\/(agent|standalone)|apps\/backend\/agent)\/(subagents\/[^/]+\/)?tools\/[^/]+\.ts$/.test(path)) return;

  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  const definitions = new Set(["defineTool", "defineWorkflowTool", "defineDynamic", "disableTool"]);
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
    const mod = node.moduleSpecifier;
    if (!mod || !ts.isStringLiteral(mod) || mod.text !== "eve/tools") continue;
    if (ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly) continue;
    const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
    if (bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
        !bindings.elements.some(e => !e.isTypeOnly && definitions.has((e.propertyName ?? e.name).text))) continue;
    assert.fail(path + " must register Eve tools in the owning role's tools/ folder. Share tools through agent-runtime or tool-providers.");
  }
}

test("production code respects tool ownership and workspace boundaries", () => {
  for (const id of agentViews.keys()) assert.ok(ids.includes(id), "Unknown view " + id);
  for (const { folder, dependencies, devDependencies, peerDependencies } of workspaces) {
    for (const name of Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies }))
      checkImport(folder, "package.json", name);
    const cwd = join(root, folder);
    const files = globSync(["**/*.{ts,tsx,mts,cts,mjs,cjs,js}"], {
      cwd, exclude: ["node_modules/**", "tests/**", "dist/**", "**/*.test.ts", "**/test-*.mjs", ".next/**", ".eve/**"],
    });
    for (const file of files) {
      const source = readFileSync(join(cwd, file), "utf8");
      checkToolOwner(folder + "/" + file, source);
      if (!folder.startsWith("agents/")) for (const id of ids)
        assert.ok(!source.includes(id), folder + "/" + file + " names " + id);
      for (const ref of ts.preProcessFile(source, true, true).importedFiles)
        checkImport(folder, file, ref.fileName);
    }
  }
});

test("tool definitions belong to the owning role or a shared tool package", () => {
  const action = 'import { defineTool as action } from "eve/tools";';
  for (const dir of ["agent/tools", "agent/subagents/analyst/tools", "standalone/tools"])
    checkToolOwner("agents/example/" + dir + "/lookup.ts", action);
  checkToolOwner("packages/agent-runtime/tools/lookup.ts", action);
  checkToolOwner("packages/tool-providers/src/lookup.ts", action);
  const helper = "agents/example/agent/lib/lookup.ts";
  checkToolOwner(helper, 'import type { ToolContext } from "eve/tools";');
  assert.throws(() => checkToolOwner(helper, action), /must register/);
  assert.throws(() => checkToolOwner(helper, 'import * as tools from "eve/tools";'), /must register/);
  assert.throws(() => checkToolOwner("apps/backend/src/tool.ts", 'import { defineDynamic } from "eve/tools";'), /must register/);
  assert.throws(() => checkToolOwner("packages/dashboard/tools/a.ts", 'export { defineWorkflowTool } from "eve/tools";'), /must register/);
});

test("forbidden imports include sibling agents, internal paths and reverse dependencies", () => {
  assert.throws(() => checkImport("agents/brand-partner", "index.ts", "@melon/ad-destination-audit/definition"));
  assert.throws(() => checkImport("apps/backend", "src/index.ts", "../../../packages/agent-contract/src/agent"));
  assert.throws(() => checkImport("packages/agent-contract", "index.ts", "@melon/agent-runtime/host"));
  assert.throws(() => checkImport("packages/dashboard", "index.ts", "@melon/agent-contract/src/agent"));
});

test("staging rejects two packages claiming the same slot", () => {
  const app = mkdtempSync(join(tmpdir(), "eve-collision-"));
  try {
    assert.throws(() => stageApp(join(root, "apps/backend"), app, [...installations, ...installations]),
      { code: "EEXIST" });
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("staging isolates the selected installation", () => {
  for (const entry of installations) {
    const app = mkdtempSync(join(tmpdir(), "eve-stage-"));
    try {
      stageApp(join(root, "apps/backend"), app, [entry]);
      assert.ok(existsSync(join(app, "agent/instructions.ts")));
      assert.ok(existsSync(join(app, "src/execute.ts")), "Preserve the deployed workflow path");
      const id = entry.agent.definition.id;
      assert.equal(existsSync(join(app, "agent/channels/slack.ts")), id === "brand-partner");
      assert.equal(existsSync(join(app, "agent/channels/tracker-slack.ts")), id === "linkedin-competitor-tracker");
      assert.equal(existsSync(join(app, "agent/extensions/partner.ts")), id === "brand-partner");
      assert.equal(existsSync(join(app, "agent/instrumentation/assessment.ts")), id === "ad-destination-audit");
      assert.deepEqual(globSync("agent/extensions/*.ts", { cwd: app }), [
        "agent/extensions/" + entry.agent.eve?.mount + ".ts",
      ]);
      assert.deepEqual(globSync("agent/subagents/**/*.ts", { cwd: app }), []);
      assert.deepEqual(globSync("agent/tools/*.ts", { cwd: app }).sort(), [
        "agent/tools/files.ts",
        "agent/tools/no_reply.ts",
        ...(entry.scheduleTool ? ["agent/tools/" + entry.scheduleTool + ".ts"] : []),
      ]);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  }
});

test("each installed Slack app has a separate Eve endpoint", () => {
  const routes = installations.flatMap(entry => entry.slack ? [entry.slack().route] : []);
  assert.equal(new Set(routes).size, routes.length);
  assert.deepEqual(routes.sort(), ["/eve/v1/slack", "/eve/v1/slack/tracker"]);
});
