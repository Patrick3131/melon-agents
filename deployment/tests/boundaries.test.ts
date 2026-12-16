import assert from "node:assert/strict";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { stageApp } from "../../apps/backend/scripts/stage";
import { installations } from "../../apps/backend/src/installation";
import { agentViews } from "../agent-views.config";

const root = resolve(import.meta.dirname, "../..");
const ids = installations.map(entry => entry.agent.definition.id);

test("only the deployment selects agent packages", () => {
  assert.deepEqual([...agentViews.keys()].sort(), ids.toSorted());
  for (const folder of ["apps/backend", "apps/dashboard", "packages/dashboard"]) {
    const cwd = join(root, folder);
    const files = globSync(["package.json", "**/*.{ts,tsx,mjs}"], {
      cwd, exclude: ["node_modules/**", "tests/**", "dist/**"],
    });
    for (const file of files) {
      const source = readFileSync(join(cwd, file), "utf8");
      for (const id of ids)
        assert.ok(!source.includes(id), folder + "/" + file + " names " + id);
      // Local UI folders can share a name with the top-level agents directory.
      for (const [, specifier] of source.matchAll(/\b(?:from\s+|import\s*\(?\s*)["'](\.[^"']+)["']/g)) {
        const target = resolve(cwd, dirname(file), specifier);
        assert.notEqual(relative(root, target).split(sep)[0], "agents", file + " imports " + specifier);
      }
    }
  }
});

test("staging rejects two packages claiming the same slot", () => {
  const app = mkdtempSync(join(tmpdir(), "eve-collision-"));
  try {
    assert.throws(() => stageApp(join(root, "apps/backend"), app, [...installations, ...installations]),
      { code: "EEXIST" });
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("staging isolates the selected installation", () => {
  for (const entry of installations) {
    const app = mkdtempSync(join(tmpdir(), "eve-stage-"));
    try {
      stageApp(join(root, "apps/backend"), app, [entry]);
      assert.ok(existsSync(join(app, "agent/instructions.ts")));
      assert.ok(existsSync(join(app, "src/execute.ts")), "Preserve the deployed workflow path");
      const id = entry.agent.definition.id;
      assert.equal(existsSync(join(app, "agent/channels/slack.ts")), id === "brand-partner");
      assert.equal(existsSync(join(app, "agent/channels/tracker-slack.ts")), id === "linkedin-competitor-tracker");
      assert.equal(existsSync(join(app, "agent/extensions/partner.ts")), id === "brand-partner");
      assert.equal(existsSync(join(app, "agent/instrumentation/assessment.ts")), id === "ad-destination-audit");
      assert.deepEqual(globSync("agent/extensions/*.ts", { cwd: app }), [
        "agent/extensions/" + entry.agent.eve?.mount + ".ts",
      ]);
      assert.deepEqual(globSync("agent/subagents/**/*.ts", { cwd: app }), []);
      assert.deepEqual(globSync("agent/tools/*.ts", { cwd: app }).sort(), [
        "agent/tools/files.ts",
        "agent/tools/no_reply.ts",
      ]);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  }
});

test("each installed Slack app has a separate Eve endpoint", () => {
  const routes = installations.flatMap(entry => entry.slack ? [entry.slack().route] : []);
  assert.equal(new Set(routes).size, routes.length);
  assert.deepEqual(routes.sort(), ["/eve/v1/slack", "/eve/v1/slack/tracker"]);
});
