import { build } from "esbuild";
import { chmod, cp, glob, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
const name = basename(root);
const out = join(root, "dist");
async function manifest(path) {
  return JSON.parse(await readFile(join(root, path, "package.json"), "utf8"));
}
const source = await manifest(".");
const repository = await manifest("../..");
if (source.name !== "@melon/" + name || basename(resolve(root, "..")) !== "agents") {
  throw new Error("Run the build inside an agents/<name> workspace.");
}
const dependencies = {};
const included = new Set();
async function collect(pkg) {
  if (included.has(pkg.name)) return;
  included.add(pkg.name);
  for (const [id, version] of Object.entries(pkg.dependencies ?? {})) {
    if (id.startsWith("@melon/")) await collect(await manifest("../../packages/" + id.slice(7)));
    else {
      if (dependencies[id] && dependencies[id] !== version)
        throw new Error("Conflicting dependency versions for " + id);
      dependencies[id] = version;
    }
  }
}
await collect(source);
const entryPoints = ["agent/agent.ts", "bin/" + name + ".ts"];
// Keep workflow tools as authored so Eve can compile their top-level directives.
entryPoints.push(...(source.agentEntries ?? []));
const exports = {};
for (const [key, file] of Object.entries(source.exports)) {
  if (key === "./dashboard") continue;
  entryPoints.push(file);
  exports[key] = { types: file.replace(/\.ts$/, ".d.ts"), default: file.replace(/\.ts$/, ".js") };
}

// Bundle workspace code. The published package depends only on public npm packages.
await rm(out, { recursive: true, force: true });
await mkdir(out);
await build({
  absWorkingDir: root,
  entryPoints,
  outbase: ".",
  outdir: out,
  platform: "node",
  target: "node24",
  bundle: true,
  format: "esm",
  splitting: true,
  chunkNames: "lib/[name]-[hash]",
  external: Object.keys(dependencies),
});
if (source.exports["./dashboard"]) {
  await build({
    absWorkingDir: root,
    entryPoints: ["dashboard/index.tsx"],
    outfile: join(out, "dashboard/index.js"),
    bundle: true,
    platform: "browser",
    format: "esm",
    jsx: "automatic",
    external: ["react", "*.css"],
  });
  for await (const file of glob("dashboard/**/*.css")) await cp(file, join(out, file));
  exports["./dashboard"] = { types: "./dashboard/index.d.ts", default: "./dashboard/index.js" };
}
const types = join(out, ".types");
execFileSync(
  "tsc",
  ["--declaration", "--emitDeclarationOnly", "--noEmit", "false", "--rootDir", "../..", "--outDir", types],
  { stdio: "inherit" },
);
for (const entry of Object.values(exports)) {
  const declaration = await readFile(join(types, "agents", name, entry.types), "utf8");
  const prefix = "../".repeat(entry.types.slice(2).split("/").length - 1) || "./";
  await writeFile(
    join(out, entry.types),
    declaration.replaceAll('"@melon/agent-contract"', '"' + prefix + 'contract/index.js"'),
  );
}
execFileSync(
  "tsc",
  [
    "-p",
    "../../packages/agent-contract",
    "--declaration",
    "--emitDeclarationOnly",
    "--noEmit",
    "false",
    "--outDir",
    join(out, "contract"),
  ],
  { stdio: "inherit" },
);
await rm(types, { recursive: true });
const executable = "./bin/" + name + ".js";
await chmod(join(out, executable), 0o755);
await cp("../../LICENSE", join(out, "LICENSE"));
for (const file of ["agent/instructions.md", "examples/input.json", ...(source.agentAssets ?? [])]) {
  if (file.startsWith("docs/") && file.endsWith(".md")) {
    await mkdir(join(out, "docs"), { recursive: true });
    const doc = await readFile(join(root, file), "utf8");
    await writeFile(join(out, file), doc.replaceAll("../../GETTING_STARTED.md", "GETTING_STARTED.md"));
  } else {
    await cp(join(root, file), join(out, file), { recursive: true });
  }
}
const guide = await readFile("../../GETTING_STARTED.md", "utf8");
await writeFile(join(out, "GETTING_STARTED.md"), guide.replaceAll("(agents/" + name + "/", "("));
const readme = (await readFile(join(root, "README.md"), "utf8")).replaceAll("../../GETTING_STARTED.md", "GETTING_STARTED.md");
await writeFile(join(out, "README.md"), readme.split("## Run with the dashboard")[0]);
await writeFile(
  join(out, "package.json"),
  JSON.stringify(
    {
      name: source.name,
      version: source.version,
      description: source.description,
      license: source.license ?? repository.license,
      type: "module",
      engines: repository.engines,
      publishConfig: { access: "public" },
      peerDependencies: source.peerDependencies,
      peerDependenciesMeta: source.peerDependenciesMeta,
      exports,
      bin: { [name]: executable },
      dependencies,
    },
    null,
    2,
  ) + "\n",
);
