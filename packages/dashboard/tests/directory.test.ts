import assert from "node:assert/strict";
import test from "node:test";
import type { Definition } from "@melon/agent-contract";
import { directory, matchDestination, shortcuts } from "../lib/directory";

function definition(id: string): Definition {
  return { id, name: "Analyst", version: "1", description: "Service desk",
    inputSchema: {}, outputSchema: {}, example: null, groups: ["North", "Policy"],
    examples: ["Draft replies to support tickets"], skills: ["escalation"],
    resources: [{ id: "cases", name: "Case files", storage: "Local", audience: "Desk", actions: "Read" }] };
}

test("search matches published tasks and groups while retaining separate IDs and private collections", () => {
  const items = directory([definition("east"), definition("west")]);
  assert.equal(items.length, 4);
  const hits = items.flatMap(item => matchDestination(item, "policy reply") ?? []);
  assert.equal(hits[0].hint?.text, "Draft replies to support tickets");
  assert.deepEqual(hits.map(h => h.item.href), ["/agents/east", "/agents/west"]);
  assert.ok(items.some(item => matchDestination(item, "escalation")));
  assert.ok(items.every(item => !matchDestination(item, "unpublished")));
});

test("large installations keep both types discoverable and filter missing shortcuts before counting", () => {
  const items = directory(Array.from({ length: 25 }, (_, i) => definition(String(i))));
  const initial = shortcuts(items, [], [], 9);
  assert.equal(initial.filter(d => d.agent).length, 5);
  const pins = ["agent/removed", ...items.slice(20,35).map(d => d.key)];
  assert.deepEqual(shortcuts(items, pins, ["collection/removed"], 9), items.slice(20,29));
  assert.deepEqual(shortcuts(items.slice(21), pins, [], 3), items.slice(21,24));
});
