import { byHandler } from "./rules.mjs";
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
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

  function dependsOn(pkg, target, visited = new Set()) {
    if (pkg === target) return true;
    if (visited.has(pkg)) return false;
    visited.add(pkg);
    return workspaces.some(w => w.folder.startsWith("agents/") && pkg.dependencies?.[w.name] &&
      dependsOn(w, target, visited));
  }

  function checkImport(folder, file, specifier) {
    const local = specifier.startsWith(".");
    const target = local ? unix(relative(root, resolve(root, folder, dirname(file), specifier))) : "";
    const dep = workspaces.find(w => local
      ? target === w.folder || target.startsWith(w.folder + "/")
      : specifier === w.name || specifier.startsWith(w.name + "/"));
    if (!dep || dep.folder === folder) return;
    const message = byHandler.workspaceImports.id + " " + folder + "/" + file + " imports " + specifier;
    assert.ok(!local, message + " outside public exports");
    if (dep.folder.startsWith("agents/") && folder !== "deployment") {
      const consumer = workspaces.find(w => w.folder === folder);
      assert.ok(folder.startsWith("agents/") && consumer?.dependencies?.[dep.name] &&
        isPublic(dep.exports, "./subagent") && !dependsOn(dep, consumer) &&
        (file === "package.json" || specifier === dep.name + "/subagent"), message);
    }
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
      assert.fail(byHandler.toolOwnership.id + " " + path + " must register Eve tools in the owning role's tools/ folder. Share tools through a shared tool package.");
    }
  }

  function checkLayout(folder) {
    const pkg = workspaces.find(w => w.folder === folder);
    assert.ok(pkg, "Unknown workspace " + folder);
    const cwd = join(root, folder);
    const { id, options } = byHandler.layout;
    const source = pkg.eve?.extension?.source;
    assert.ok(source && resolve(cwd, source).startsWith(cwd + sep), id + " invalid extension source in " + folder);
    for (const file of [...options.required, join(source, options.extensionEntry)])
      assert.ok(existsSync(join(cwd, file)), id + " missing " + folder + "/" + file);
  }

  function checkMounts() {
    const mounts = new Map();
    for (const { folder } of workspaces.filter(w => w.folder.startsWith("agents/"))) {
      const paths = globSync("host/eve/agent/extensions/*.ts", { cwd: join(root, folder) });
      assert.equal(paths.length, 1, byHandler.mountIdentity.id + " expected one mount in " + folder);
      const name = paths[0].split(sep).at(-1).slice(0, -3);
      assert.ok(!mounts.has(name), "Duplicate mount " + name + " in " + folder + " and " + mounts.get(name));
      mounts.set(name, folder);
    }
    return mounts;
  }

  // Agent IDs are literal identities. Ordinary variable names, service verbs
  // such as "directory.lookup" and explanatory text are not routing decisions.
  function checkAgentIds(path, source) {
    if (!ids.some(id => source.includes(id))) return;
    const visit = node => {
      if (ts.isStringLiteralLike(node)) {
        const id = node.text.replace(/^agents\//, "");
        assert.ok(!ids.includes(id), path + " names " + id);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest));
  }

  function checkAll(owner) {
    if (owner) assert.ok(workspaces.some(w => w.folder === owner), "Unknown workspace " + owner);
    for (const { folder, dependencies, devDependencies, peerDependencies } of workspaces) {
      if (owner && folder !== owner) continue;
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
        if (folder !== "deployment" && !folder.startsWith("agents/"))
          checkAgentIds(folder + "/" + file, source);
        for (const ref of ts.preProcessFile(source, true, true).importedFiles)
          checkImport(folder, file, ref.fileName);
      }
    }
  }

  return { checkAll: () => checkAll(), checkOwner: checkAll, checkImport, checkToolOwner, checkLayout, checkMounts };
}
