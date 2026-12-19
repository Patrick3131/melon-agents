import assert from "node:assert/strict";
import test from "node:test";
import { operator } from "../agent/lib/access";
import { mount } from "../config";

test("direct research is limited to the installation's dashboard owner", () => {
  const owner = {
    authenticator: "workbench-operator",
    principalId: "local-operator",
    attributes: { melonMount: mount, address: "dashboard" },
  };
  const allowed = (current: typeof owner | null, parent: object | null = null) =>
    operator({ id: "session", auth: { current }, parent } as Parameters<typeof operator>[0]);

  assert.ok(allowed(owner));
  assert.ok(!allowed(null));
  assert.ok(!allowed(owner, { sessionId: "parent" }));
  assert.ok(!allowed({ ...owner, principalId: "other" }));
  assert.ok(!allowed({ ...owner, attributes: { ...owner.attributes, melonMount: "other" } }));
  assert.ok(!allowed({ ...owner, attributes: { ...owner.attributes, address: "external" } }));
});
