import { constants, copyFileSync, cpSync, existsSync, globSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
  for (const { agent } of entries) {
    const dir = resolve(root, "../../agents", agent.definition.id);
    const overlay = join(dir, "host/eve");
    const mount = agent.eve?.mount;
    if (!mount || !existsSync(join(overlay, "agent/extensions", mount + ".ts")))
      throw Error("Missing Eve extension mount for " + agent.definition.id);
    for (const file of globSync("**/*.ts", { cwd: overlay })) stage(join(overlay, file), file);
  }
}
