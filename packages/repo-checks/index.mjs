import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

const unix = path => path.split(sep).join("/");
const read = path => JSON.parse(readFileSync(path, "utf8"));

function isPublic(exports, key) {
  if (!exports) return false;
  const keys = Object.keys(exports);
  if (!keys.some(k => k.startsWith("."))) return key === ".";
  if (Object.hasOwn(exports, key)) return exports[key] != null;
  const match = keys.filter(k => k.includes("*")).sort((a, b) => b.length - a.length)
    .find(k => {
      const [prefix, suffix] = k.split("*");
      return key.startsWith(prefix) && key.endsWith(suffix) && key.length >= k.length;
    });
  return !!match && exports[match] != null;
}

export function workspaceChecks(root, {
  sharedTools = [], agentIds, packageDependencies, exclude = [],
  allowBackendTools = false, standalone = false, generated = [],
} = {}) {
  const patterns = read(join(root, "package.json")).workspaces;
  const workspaces = globSync(patterns.map(pattern => pattern + "/package.json"), { cwd: root })
    .map(path => ({ ...read(join(root, path)), folder: unix(dirname(path)) }))
    .filter(w => !exclude.includes(w.folder));
  assert.ok(workspaces.length, "No npm workspaces found in " + root);
  const ids = agentIds ?? workspaces.filter(w => w.folder.startsWith("agents/")).map(w => w.name.split("/").at(-1));

  function checkImport(folder, file, specifier) {
    const local = specifier.startsWith(".");
    const target = local ? unix(relative(root, resolve(root, folder, dirname(file), specifier))) : "";
    const dep = workspaces.find(w => local
      ? target === w.folder || target.startsWith(w.folder + "/")
      : specifier === w.name || specifier.startsWith(w.name + "/"));
    if (!dep || dep.folder === folder) return;
    const message = folder + "/" + file + " imports " + specifier;
    assert.ok(!local, message + " outside public exports");
    if (dep.folder.startsWith("agents/")) assert.equal(folder, "deployment", message);
    if (dep.folder === "deployment") assert.ok(folder.startsWith("apps/"), message);
    if (dep.folder.startsWith("apps/")) {
      assert.ok(allowBackendTools && dep.folder === "apps/backend" && folder.startsWith("agents/") &&
        (file === "package.json" || file.startsWith("host/eve/")), message);
    }
    if (packageDependencies && folder.startsWith("packages/")) {
      assert.ok(packageDependencies[folder]?.includes(dep.name), message);
    }
    if (file !== "package.json") {
      assert.ok(isPublic(dep.exports, "." + specifier.slice(dep.name.length)), message + " outside public exports");
    }
  }

  function checkToolOwner(path, source) {
    if (!source.includes("eve/tools") || sharedTools.some(folder => path.startsWith(folder + "/"))) return;
    if (/^(agents\/[^/]+\/agent|apps\/backend\/agent)\/(subagents\/[^/]+\/)?tools\/[^/]+\.ts$/.test(path)) return;
    if (standalone && /^agents\/[^/]+\/standalone\/(subagents\/[^/]+\/)?tools\/[^/]+\.ts$/.test(path)) return;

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
      assert.fail(path + " must register Eve tools in the owning role's tools/ folder. Share tools through a shared tool package.");
    }
  }

  function checkAll() {
    for (const { folder, dependencies, devDependencies, peerDependencies } of workspaces) {
      for (const name of Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies }))
        checkImport(folder, "package.json", name);
      const cwd = join(root, folder);
      const files = globSync(["**/*.{ts,tsx,mts,cts,mjs,cjs,js}"], {
        cwd, exclude: ["node_modules/**", "tests/**", "dist/**", "**/*.test.ts", "**/test-*.mjs", ".next/**", ".eve/**", ".output/**", ...generated],
      });
      for (const path of files) {
        const file = unix(path);
        const source = readFileSync(join(cwd, file), "utf8");
        checkToolOwner(folder + "/" + file, source);
        if (folder !== "deployment" && !folder.startsWith("agents/")) for (const id of ids)
          assert.ok(!source.includes(id), folder + "/" + file + " names " + id);
        for (const ref of ts.preProcessFile(source, true, true).importedFiles)
          checkImport(folder, file, ref.fileName);
      }
    }
  }

  return { checkAll, checkImport, checkToolOwner };
}
