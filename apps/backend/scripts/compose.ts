import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installations } from "../src/installation";
import { relocateSandboxRoots, shareRegistry, stageApp } from "./stage";

const root = resolve(import.meta.dirname, "..");
const app = mkdtempSync(resolve(root, "../../deployment/.eve-host-"));
try {
  stageApp(root, app, installations);
  const build = process.argv[2] === "build";
  if (build) shareRegistry(app);
  const cli = fileURLToPath(new URL("../../../node_modules/eve/bin/eve.js", import.meta.url));
  const loader = build ? ["--import", "tsx"] : [];
  execFileSync(process.execPath, [...loader, cli, ...process.argv.slice(2)], { cwd: app, stdio: "inherit" });
  if (build) {
    relocateSandboxRoots(app);
    const templates = ".eve/sandbox-cache/just-bash/templates";
    cpSync(join(app, templates), join(root, templates), { recursive: true });
    const output = join(root, ".output");
    const previous = join(app, "previous");
    if (existsSync(output)) renameSync(output, previous);
    try {
      renameSync(join(app, ".output"), output);
    } catch (error) {
      if (existsSync(previous) && !existsSync(output)) renameSync(previous, output);
      throw error;
    }
  }
} finally {
  rmSync(app, { recursive: true, force: true });
}
