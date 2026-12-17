// Eve compiles application entry points outside node_modules and resolves the
// consumer's deployment registry relative to the project root.
import { cpSync, existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";

const source = join(import.meta.dirname, "source");
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const manifest = ".melon/manifest.json";
const previous = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
const files = {};
for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const file = relative(source, path).replace(/^apps\b/, ".melon");
  files[file] = hash(path);
  if (existsSync(file) && !Object.hasOwn(previous, file) && hash(file) !== files[file])
    throw Error("Refusing to overwrite " + file);
}
// Only remove unmodified source from a previous installation.
for (const [file, digest] of Object.entries(previous)) {
  if (!/^\.melon[\\/](backend|dashboard)[\\/]/.test(file) || file.split(/[\\/]/).includes("..")) continue;
  if (!Object.hasOwn(files, file) && existsSync(file) && hash(file) === digest) unlinkSync(file);
}
cpSync(join(source, "apps"), ".melon", { recursive: true });
cpSync(join(source, "tsconfig.base.json"), "tsconfig.base.json");
writeFileSync(manifest, JSON.stringify(files));
