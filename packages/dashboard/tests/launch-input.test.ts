import test from "node:test";
import assert from "node:assert/strict";
import { parseField } from "../lib/launch-input";

test("schema controls preserve false, zero, free text and structured values", () => {
  const list = { type: "array", items: { type: "string" }, minItems: 1 };
  assert.equal(parseField("available", { type: "boolean" }, "false", true), false);
  assert.equal(parseField("stock", { type: "number" }, "0", true), 0);
  assert.equal(parseField("state", { enum: ["reserved"] }, "reserved", true), "reserved");
  assert.deepEqual(parseField("items", list, "New York, NY\nParis", true), ["New York, NY", "Paris"]);
  assert.deepEqual(parseField("hosts", { ...list, items: { type: "string", format: "hostname" } }, "a.test, b.test", true), ["a.test", "b.test"]);
  assert.equal(parseField("items", list, "", false), undefined);
  assert.throws(() => parseField("items", list, "", true));
  assert.throws(() => parseField("stock", { type: "integer" }, "1.5", true));
  assert.deepEqual(parseField("nested", {}, '{"x":true}', false), { x: true });
});
