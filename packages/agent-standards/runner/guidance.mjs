import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

const limit = 75;
const guidance = path => /^(agents|context)\.md$/i.test(basename(path));

function* archive(root, directory = "") {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") yield* archive(root, path);
    } else if (guidance(path)) yield path;
  }
}

export function checkGuidance(root = process.cwd()) {
  const paths = existsSync(join(root, ".git"))
    ? execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        { cwd: root, encoding: "utf8" }).split("\0").filter(guidance)
    : archive(root);
  let checked = 0;
  const failures = [];
  for (const path of [...new Set(paths)].sort()) {
    const file = join(root, path);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    checked++;
    const lines = readFileSync(file, "utf8").split(/\r\n|\r|\n/u);
    const count = lines.length - Number(lines.at(-1) === "");
    if (count > limit) failures.push(`${path} has ${count} lines (maximum ${limit}).`);
  }
  if (failures.length) throw Error(failures.join("\n"));
  return `Checked ${checked} guidance files (maximum ${limit} lines each).`;
}

if (import.meta.main) console.log(checkGuidance());
