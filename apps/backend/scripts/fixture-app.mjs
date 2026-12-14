import { cp, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// eve start owns <app>/.eve/.workflow-data, irrespective of the workbench's
// WORKFLOW_LOCAL_DATA_DIR. Never recover the developer's runs in a simulator.
export async function fixtureApp(directory) {
  const root = resolve(import.meta.dirname, "..");
  const dependencies = resolve(root, "../../node_modules");
  await symlink(dependencies, join(directory, "node_modules"), "dir");
  // Prepared templates are build artifacts. Never copy live sandbox sessions.
  for (const path of [
    "package.json",
    "agent",
    ".output",
    ".eve/sandbox-cache/just-bash/templates",
  ]) {
    await cp(join(root, path), join(directory, path), { recursive: true });
  }
  return {
    cwd: directory,
    args: [
      "--import",
      new URL("./internal-key.mjs", import.meta.url).href,
      fileURLToPath(
        new URL("./bin/eve.js", import.meta.resolve("eve/package.json")),
      ),
      "start",
      "--host",
      "127.0.0.1",
    ],
  };
}
