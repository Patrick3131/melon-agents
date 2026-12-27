// Stage the installed backend dependency tree for Docker without a second
// install. Keep npm's exact nested versions, platform binaries and workspace
// links. Docker copies the workspace sources and Eve output separately.
import { cpSync, existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, resolve } from "node:path";

const root = process.cwd();
const seen = new Set();

function visit(directory) {
  if (seen.has(directory)) return;
  seen.add(directory);
  const local = relative(root, directory);
  if (local.startsWith("..")) throw Error("Unexpected dependency outside the project");
  if (local.split("/").includes("node_modules")) {
    cpSync(directory, join("/runtime", local), {
      recursive: true,
      verbatimSymlinks: true,
      filter: file => basename(file) !== "node_modules",
    });
  }
  if (lstatSync(directory).isSymbolicLink()) return visit(realpathSync(directory));
  const file = join(directory, "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const loader = createRequire(file);
  const dependencies = { ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies };
  // The installation declares views for the separate dashboard process.
  if (pkg.name === "@melon/installation") delete dependencies["@melon/dashboard"];
  if (pkg.peerDependenciesMeta?.next?.optional) delete dependencies.next;
  for (const name of Object.keys(dependencies)) {
    const target = loader.resolve.paths(name + "/package.json")?.map(path => join(path, name))
      .find(path => existsSync(join(path, "package.json")));
    if (target) visit(target);
    else if (!pkg.optionalDependencies?.[name] && !pkg.peerDependenciesMeta?.[name]?.optional)
      throw Error("Missing " + name + " required by " + pkg.name);
  }
}

visit(resolve(process.argv[2]));
visit(resolve("node_modules/tsx"));
