import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { scaffold } from "../../packages/agent-scaffold/index.ts";
import { plan, workspaces } from "./plan.mjs";
import { chdir, cwd } from "node:process";

const root = cwd();
const runner = resolve("scripts/check/index.mjs");
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[Math.floor((values.length - 1) / 2)] + sorted[Math.floor(values.length / 2)]) / 2;
}
const input = {
  name: "example",
  description: "Extract a due date",
  instructions: "Return a stated due date or say unknown if none was supplied.",
  example: "Due on Monday",
  expected: "Identifies Monday",
  contrast: "Due soon",
  contrastExpected: "Marks date unknown",
};
// Interleave sizes so thermal throttling and OS cache warming affect each cohort.
const smoke = process.argv.includes("--smoke");
const sizes = smoke ? [3] : [3, 30, 100];
const samples = new Map(sizes.map((size) => [size, { planning: [], cold: [], warm: [] }]));
for (let round = 0; round < (smoke ? 1 : 6); round++)
  for (const index of sizes.keys()) {
    const size = sizes[(round + index) % sizes.length];
    const temp = mkdtempSync(join(tmpdir(), "agent-check-"));
    function write(path, data) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data));
    }
    try {
      chdir(temp);
      for (const file of ["node_modules", "tsconfig.base.json", "eslint.config.mjs"])
        symlinkSync(join(root, file), file);
      write(".gitignore", "node_modules/\n.turbo/\n");
      write("package.json", {
        name: "fixture",
        private: true,
        packageManager: "npm@11.19.1",
        workspaces: ["agents/*"],
      });
      write("turbo.json", { tasks: { lint: {}, typecheck: {}, test: {} } });
      for (const [file, data] of Object.entries(scaffold(input))) write("agents/example/" + file, data);
      const packages = {
        "": { workspaces: ["agents/*"] },
        "agents/example": JSON.parse(scaffold(input)["package.json"]),
        "node_modules/@melon/example": { resolved: "agents/example", link: true },
      };
      for (let i = 1; i < size; i++) {
        const fail = "node -e 'process.exit(1)'";
        write("agents/other-" + i + "/package.json", {
          name: "other-" + i,
          version: "1.0.0",
          scripts: { test: fail, lint: fail, typecheck: fail },
        });
        packages["agents/other-" + i] = { name: "other-" + i, version: "1.0.0" };
        packages["node_modules/other-" + i] = { resolved: "agents/other-" + i, link: true };
        write(
          "agents/other-" + i + "/agent/lib/broken.ts",
          "throw new Error('Unrelated sibling'); invalid syntax",
        );
      }
      write("package-lock.json", { name: "fixture", lockfileVersion: 3, packages });
      write("agents/example/agent/lib/ranking.ts", "export const rank = 1;");
      const { planning, cold, warm } = samples.get(size);
      const start = performance.now();
      const jobs = plan({ work: workspaces(), files: ["agents/example/agent/lib/ranking.ts"] });
      planning.push(performance.now() - start);
      assert.deepEqual(
        jobs.map((j) => j.task),
        ["standards.owner", "lint.owner", "types.owner", "tests.owner"],
      );

      for (const times of [cold, warm]) {
        const before = performance.now();
        const report = JSON.parse(
          execFileSync(process.execPath, [runner, "--agent", "example", "--json"], { encoding: "utf8" }),
        );
        times.push(performance.now() - before);
        assert.equal(report.executed.length, 3);
        assert.ok(
          report.executed.every(
            (t) => t.id.startsWith("@melon/example#") && t.cache === (times === cold ? "MISS" : "HIT"),
          ),
        );
        assert.deepEqual(
          report.results.map((r) => [r.task, r.target]),
          jobs.map((j) => [j.task, j.target]),
        );
      }
      if (smoke && process.argv.includes("--package-sample")) {
        for (const file of ["scripts", "deployment", "LICENSE", "packages"])
          symlinkSync(join(root, file), file);
        execFileSync("npm", ["run", "build", "-w", "agents/example"], { stdio: "inherit" });
        const help = execFileSync(
          process.execPath,
          ["agents/example/dist/standalone/bin/example.js", "--help"],
          { encoding: "utf8" },
        );
        assert.match(help, /Usage: example/);
      }
    } finally {
      chdir(root);
      rmSync(temp, { recursive: true, force: true });
    }
  }
for (const [size, { planning, cold, warm }] of samples)
  console.log(
    JSON.stringify({ size, planningMs: median(planning), coldMs: median(cold), warmMs: median(warm) }),
  );
