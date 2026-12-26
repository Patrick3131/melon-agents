import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { test } from "node:test";
import { installations } from "../../apps/backend/src/installation";
import { installation as web } from "../../agents/web-researcher/host";

for (const { agent } of [...installations, web]) {
  const { definition: def, eve } = agent;
  test(def.id + " publishes resolvable behavior references", () => {
    const root = resolve(import.meta.dirname, "../../agents", def.id);
    const roles = new Set([
      eve?.lead?.id ?? "coordinator",
      ...Object.entries(eve?.subagents ?? {}).map(([name, role]) => role.id ?? name),
    ]);
    const items = def.behaviors ?? [];
    const ids = new Set(items.map(item => item.id));
    assert.equal(ids.size, items.length, "Duplicate behavior ID");
    for (const item of items) {
      const file = resolve(root, item.source);
      assert.ok(file.startsWith(root + sep) && statSync(file).isFile(), item.source);
      for (const id of item.roleIds ?? []) assert.ok(roles.has(id), id);
      for (const id of item.related ?? []) assert.ok(id !== item.id && ids.has(id), id);
      if (item.skill) {
        const bundle = def.skillBundles?.find(skill => skill.name === item.skill);
        assert.equal(bundle?.files[item.source], readFileSync(file, "utf8"), item.source);
      }
    }
  });
}
