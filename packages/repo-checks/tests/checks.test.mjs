import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ESLint } from "eslint";
import config from "../eslint.mjs";
import { workspaceChecks } from "../index.mjs";

test("the preset catches multiple Eve tools and restricts environment reads to configs", async () => {
  const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config });
  const errors = async (text, filePath) => (await eslint.lintText(text, { filePath }))[0].messages.map(m => m.ruleId);
  assert.deepEqual(await errors('import { defineTool as tool } from "eve/tools"; tool({}); tool({});', "agent/tools/a.ts"),
    ["melon/one-tool-per-file"]);
  const env = "export const key = process.env.KEY;";
  assert.deepEqual(await errors(env, "agent/lib/a.ts"), ["no-restricted-properties"]);
  assert.deepEqual(await errors(env, "config.ts"), []);
  assert.deepEqual(await errors(env, "tests/a.test.ts"), []);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "repo-checks-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path, value) {
    writeFileSync(join(root, path), typeof value === "string" ? value : JSON.stringify(value));
  }
  write("package.json", { workspaces: ["apps/*", "agents/*", "packages/*", "deployment"] });
  for (const [folder, name] of [["agents/demo", "demo"], ["apps/backend", "backend"],
    ["packages/runtime", "runtime"], ["deployment", "deployment"]]) {
    mkdirSync(join(root, folder), { recursive: true });
    write(folder + "/package.json", { name: "@example/" + name, exports: {
      ".": "./index.ts", "./tools/*": "./tools/*.ts", "./tools/private": null,
    } });
  }
  return { write, ...workspaceChecks(root, { sharedTools: ["packages/runtime"] }) };
}

test("workspace scans reject private imports, relative crossings and agent IDs in shared code", t => {
  const { write, checkAll, checkImport } = fixture(t);
  write("deployment/index.ts", 'import "@example/demo";');
  write("apps/backend/index.ts", 'import "@example/runtime/tools/read";');
  checkAll();
  for (const specifier of ["@example/runtime/tools/private", "@example/demo", "../../packages/runtime/index"]) {
    assert.throws(() => checkImport("apps/backend", "index.ts", specifier));
  }
  write("packages/runtime/index.ts", 'export const id = "demo";');
  assert.throws(checkAll, /names demo/);
  write("packages/runtime/index.ts", 'export const load = () => import("@example/backend");');
  assert.throws(checkAll, /imports @example\/backend/);
});

test("tool factories belong to the owning role or a designated shared package", t => {
  const { checkToolOwner } = fixture(t);
  const action = 'import { defineTool as action } from "eve/tools";';
  checkToolOwner("agents/example/agent/tools/lookup.ts", action);
  checkToolOwner("agents/example/agent/subagents/analyst/tools/lookup.ts", action);
  checkToolOwner("packages/runtime/lookup.ts", action);
  const helper = "agents/example/agent/lib/lookup.ts";
  checkToolOwner(helper, 'import type { ToolContext } from "eve/tools";');
  for (const source of [action, 'import * as tools from "eve/tools";',
    'import { defineDynamic } from "eve/tools";', 'export { defineWorkflowTool } from "eve/tools";']) {
    assert.throws(() => checkToolOwner(helper, source), /must register/);
  }
});
