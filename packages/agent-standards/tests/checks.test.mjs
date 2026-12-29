import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ESLint } from "eslint";
import { rules, validateRules } from "../rules.mjs";
import config from "../eslint.mjs";
import { workspaceChecks } from "../index.mjs";

test("the preset catches multiple Eve tools and restricts environment reads to configs", async () => {
  const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config });
  const errors = async (text, filePath) => (await eslint.lintText(text, { filePath }))[0].messages.map(m => m.ruleId);
  assert.deepEqual(await errors('import { defineTool as tool } from "eve/tools"; tool({description:"read"}); tool({description:"write"});', "agent/tools/a.ts"),
    ["melon/one-tool-per-file"]);
  for (const options of ["{}", "{description: '  '}"]) {
    const [result] = await eslint.lintText('import { defineTool } from "eve/tools"; defineTool(' + options + ');', { filePath: "agent/tools/a.ts" });
    assert.equal(result.messages[0]?.messageId, "description");
  }
  assert.deepEqual(await errors('import { defineTool } from "eve/tools"; defineTool({...existing});', "agent/tools/a.ts"), []);
  const env = "export const key = process.env.KEY;";
  assert.deepEqual(await errors(env, "agent/lib/a.ts"), ["no-restricted-properties"]);
  assert.deepEqual(await errors(env, "config.ts"), []);
  assert.deepEqual(await errors(env, "tests/a.test.ts"), []);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "standards-"));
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
  return { root, write, ...workspaceChecks(root, { sharedTools: ["packages/runtime"] }) };
}

test("workspace scans reject private imports, relative crossings and agent IDs in shared code", t => {
  const { write, checkAll, checkImport } = fixture(t);
  write("deployment/index.ts", 'import "@example/demo";');
  write("apps/backend/index.ts", 'import "@example/runtime/tools/read";');
  checkAll();
  for (const specifier of ["@example/runtime/tools/private", "@example/demo", "../../packages/runtime/index"]) {
    assert.throws(() => checkImport("apps/backend", "index.ts", specifier));
  }
  write("packages/runtime/index.ts", 'const demo = "demo.lookup"; // demo service');
  checkAll();
  write("apps/backend/index.ts", 'const member = "agents/demo";');
  assert.throws(checkAll, /names demo/);
  write("apps/backend/index.ts", 'import "@example/runtime/tools/read";');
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

test("duplicate IDs, unknown handlers and incomplete review rules are rejected", () => {
  const validate = list => validateRules({schemaVersion:1,rules:list});
  assert.throws(()=>validate([...rules,rules[0]]));
  assert.throws(()=>validate(rules.map(r=>r.question?{...r,question:""}:r)));
  assert.throws(()=>validate(rules.map(r=>({...r,implementation:"typo"}))));
});

test("a broken sibling is isolated but duplicate mounts fail registration", t => {
  const {root,write}=fixture(t);
  for(const name of ["demo","other"]){
    const dir="agents/"+name;
    for(const child of ["host/eve/agent/extensions","agent","examples"])
      mkdirSync(join(root,dir,child),{recursive:true});
    write(dir+"/package.json",{name,eve:{extension:{source:"./agent"}}});
    write(dir+"/host/eve/agent/extensions/demo.ts","");
    write(dir+"/definition.ts","");
    write(dir+"/agent/extension.ts","");
    write(dir+"/examples/input.json",{});
  }
  write("agents/other/agent/broken.ts",'import { defineTool } from "eve/tools";');
  const checks=workspaceChecks(root);
  assert.throws(()=>checks.checkLayout("agents/demo"),/config.ts/);
  write("agents/demo/config.ts","");
  checks.checkLayout("agents/demo");
  checks.checkOwner("agents/demo");
  assert.throws(checks.checkAll,/must register/);
  assert.throws(checks.checkMounts,/Duplicate mount/);
});

test("host inspection catches orphaned catalog slots, blank descriptions and stale grants", async t => {
  const { checkToolCatalog } = await import("../runner/inspect.mjs");
  const { root, write } = fixture(t);
  const agent = {
    eve: { dynamicTools: { assigned: { read: { description: "Load an assignment" } } } },
    definition: { capabilities: [{ name: "edit", roleIds: ["reviewer"], description: "Edit" }] },
  };
  assert.throws(() => checkToolCatalog(root, agent), /Missing dynamic tool slot assigned/);
  mkdirSync(join(root, "tools"));
  write("tools/assigned.ts", 'throw Error("Never load a live resolver")');
  assert.throws(() => checkToolCatalog(root, agent), /Unknown tool caller reviewer/);
  agent.eve.subagents = { review_worker: { id: "reviewer" } };
  checkToolCatalog(root, agent);
  agent.eve.dynamicTools.assigned.read.description = "  ";
  assert.throws(() => checkToolCatalog(root, agent), /Missing tool description for read/);
});
