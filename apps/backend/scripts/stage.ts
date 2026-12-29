import { constants, copyFileSync, cpSync, existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Installation } from "@melon/agent-runtime/host";

// Eve resolves mounts by path and compiles workflow directives inside its app.
// Keep its build inputs separate from both the watched sources and live sessions.
export function stageApp(root: string, app: string, entries: Installation[]) {
  function stage(source: string, path: string) {
    const target = join(app, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  }
  for (const file of ["package.json", "tsconfig.json", "agent", "evals", "src"])
    cpSync(join(root, file), join(app, file), { recursive: true });
  if (entries.some(entry => entry.build?.workflow)) {
    stage(join(root, "scripts/workflow-tool.template"), "agent/tools/workflow.ts");
  }
  for (const { agent } of entries) {
    // Both workspace links and installed packages expose their root definition.
    const definition = import.meta.resolve("@melon/" + agent.definition.id + "/definition");
    const overlay = fileURLToPath(new URL("./host/eve/", definition));
    const mount = agent.eve?.mount;
    if (!mount || !existsSync(join(overlay, "agent/extensions", mount + ".ts")))
      throw Error("Missing Eve extension mount for " + agent.definition.id);
    for (const file of globSync("**/*.ts", { cwd: overlay })) stage(join(overlay, file), file);
  }
}

// Eve inlines relative imports for every tool. A package import lets Eve
// share this build's registry until Nitro bundles the final server. Leave
// the original beside its entry point so relative imports keep resolving.
export function shareRegistry(app: string) {
  const registry = join(app, "src/registry.mjs");
  const shared = join(app, "node_modules/@melon/registry");
  mkdirSync(shared, { recursive: true });
  renameSync(registry, join(app, "src/installation-registry.mjs"));
  writeFileSync(join(shared, "index.mjs"), 'export { install } from "../../../src/installation-registry.mjs";\n');
  writeFileSync(registry, 'export { install } from "@melon/registry/index.mjs";\n');
}

// Eve 1.30 embeds the temporary app root in the host and every subagent.
// The server starts beside the copied templates, including in Docker and fixtures.
// Only rewrite the exact appRoot field inside Eve's serialized metadata.
export function relocateSandboxRoots(app: string) {
  const output = join(app, ".output/server");
  const field = String.raw`\"appRoot\":`;
  const staged = field + JSON.stringify(JSON.stringify(app)).slice(1, -1);
  let patched = false;
  for (const name of globSync("**/*.mjs", { cwd: output })) {
    const file = join(output, name);
    const code = readFileSync(file, "utf8");
    if (!code.includes(staged)) continue;
    writeFileSync(file, code.replaceAll(staged, field + '" + JSON.stringify(process.cwd()) + "'));
    patched = true;
  }
  if (!patched) throw Error("Could not locate Eve's sandbox appRoot. Check the installed Eve build format.");
}
