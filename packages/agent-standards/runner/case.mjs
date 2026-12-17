import { testEnvironment } from "./config.mjs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

export function runCases(files, pattern) {
  assert.ok(files.length, "No test files selected");
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--test",
      "--test-reporter=" + new URL("./reporter.mjs", import.meta.url).href,
      ...(pattern ? ["--test-name-pattern=" + pattern] : []),
      ...files.map((f) => resolve(f)),
    ],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, env: testEnvironment() },
  );
  if (result.error) throw result.error;
  const cases = result.stdout
    .split("\n")
    .filter(Boolean)
    .map((row) => JSON.parse(row));
  const failures = cases.filter((c) => c.failure);
  if (result.status !== 0 || failures.length)
    throw Error(
      failures.map((f) => f.failure + "\n" + f.reason).join("\n") || result.stderr || "Test process failed",
    );
  const executed = cases.filter((c) => !c.suite);
  assert.ok(executed.length, "NO_MATCHING_CASE: no non-skipped test executed");
  return executed;
}

export function isolate(file) {
  const cases = runCases([file]);
  // Node can select cases inside describe(), but dynamic t.test() children
  // are created only after the parent runs. Keep those with their parent.
  const titles = cases.map((c) => c.path.join(" "));
  const names = new Set(
    cases
      .filter((c) => !c.path.slice(1).some((_, i) => titles.includes(c.path.slice(0, i + 1).join(" "))))
      .map((c) => c.path.join(" ")),
  );
  assert.ok(names.size, "No selectable top-level cases in " + file);
  for (const name of names) {
    const pattern = "^" + RegExp.escape(name) + "$";
    const selected = runCases([file], pattern);
    assert.equal(selected.filter((c) => c.path.join(" ") === name).length, 1, "Ambiguous test title " + name);
  }
  return names.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, pattern] = process.argv;
  assert.ok(file && pattern, "Usage: npm run check:case -- <file> <pattern>");
  for (const c of runCases([file], pattern)) console.log("Passed", c.name);
}
