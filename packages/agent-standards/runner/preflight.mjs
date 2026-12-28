import { checkDefinitions } from "../definitions.mjs";
import { checkGuidance } from "./guidance.mjs";
import { outputFile } from "./config.mjs";
// Runs before npm ci. Keep this module free of workspace dependencies.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";
import assert from "node:assert/strict";
import policy from "./policy.mjs";

export function comparison(base, cwd = process.cwd()) {
  if (!base || base.startsWith("-")) throw Error("Missing or invalid base");
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    });
  const revision = git("rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim();
  git("merge-base", "--is-ancestor", revision, "HEAD");
  const files = git("diff", "--no-renames", "--name-only", "-z", revision, "HEAD", "--")
    .split("\0")
    .filter(Boolean);
  return { revision, files };
}

export function docsOnly(files) {
  return (
    files.length > 0 && files.every((file) => policy.ci.docs.some((pattern) => matchesGlob(file, pattern)))
  );
}

export function checkLinks(file) {
  if (!existsSync(file)) return;
  for (const [, url] of readFileSync(file, "utf8").matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
    if (/^(?:[a-z]+:|\/)/i.test(url)) continue;
    assert.ok(
      existsSync(join(dirname(file), decodeURIComponent(url))),
      file + " has a missing link to " + url,
    );
  }
}

if (import.meta.main) {
  checkDefinitions(process.cwd());
  console.log(checkGuidance());
  let diff;
  try {
    diff = comparison(process.argv[2]);
  } catch {
    console.log("No verified ancestor. Running full CI.");
  }
  if (diff?.files.includes("legacy-agents.json") && existsSync("legacy-agents.json")) {
    // Bootstrap once on adoption. Later comparisons may only drop old exceptions.
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
    if (git("ls-tree", "--name-only", diff.revision, "--", "legacy-agents.json").trim()) {
      const previous = new Set(JSON.parse(git("show", diff.revision + ":legacy-agents.json")));
      for (const dir of JSON.parse(readFileSync("legacy-agents.json", "utf8")))
        assert.ok(previous.has(dir), "Cannot add a new legacy role: " + dir);
    }
  }
  const docs = docsOnly(diff?.files ?? []);
  if (docs) {
    for (const file of diff.files) checkLinks(file);
    console.log("Documentation links checked. No dependencies required.");
  }
  appendFileSync(outputFile, "docs=" + docs + "\nbase=" + (diff?.revision ?? "") + "\n");
}
