import { workspaceChecks } from "@melon/repo-checks";
import assert from "node:assert/strict";
import { existsSync, globSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { stageApp } from "../../apps/backend/scripts/stage";
import { installations } from "../../apps/backend/src/installation";
import { agentViews } from "../agent-views.config";

const root = resolve(import.meta.dirname, "../..");
const ids = installations.map(entry => entry.agent.definition.id);

const { checkAll, checkImport, checkToolOwner } = workspaceChecks(root, {
  agentIds: ids,
  sharedTools: ["packages/agent-runtime", "packages/tool-providers"],
  standalone: true,
  allowBackendTools: true,
  // This deployment wires source modules directly into the staged Eve application.
  exclude: ["deployment"],
  packageDependencies: {
    "packages/agent-runtime": ["@melon/agent-contract", "@melon/tool-providers"],
    "packages/dashboard": ["@melon/agent-contract"],
  },
});

test("production code respects tool ownership and workspace boundaries", () => {
  for (const id of agentViews.keys()) assert.ok(ids.includes(id), "Unknown view " + id);
  checkAll();
});

test("tool definitions belong to the owning role or a shared tool package", () => {
  const action = 'import { defineTool as action } from "eve/tools";';
  for (const dir of ["agent/tools", "agent/subagents/analyst/tools", "standalone/tools"])
    checkToolOwner("agents/example/" + dir + "/lookup.ts", action);
  checkToolOwner("packages/agent-runtime/tools/lookup.ts", action);
  checkToolOwner("packages/tool-providers/src/lookup.ts", action);
});

test("forbidden imports include sibling agents, internal paths and reverse dependencies", () => {
  assert.throws(() => checkImport("agents/brand-partner", "index.ts", "@melon/ad-destination-audit/definition"));
  assert.throws(() => checkImport("apps/backend", "src/index.ts", "../../../packages/agent-contract/src/agent"));
  assert.throws(() => checkImport("packages/agent-contract", "index.ts", "@melon/agent-runtime/host"));
  assert.throws(() => checkImport("packages/dashboard", "index.ts", "@melon/agent-contract/src/agent"));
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
        ...(entry.scheduleTool ? ["agent/tools/" + entry.scheduleTool + ".ts"] : []),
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
