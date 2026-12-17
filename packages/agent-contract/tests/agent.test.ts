import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { defineAgent, redact } from "@melon/agent-contract";

test("nested credentials and signed URLs are redacted", () => {
  assert.deepEqual(
    redact({
      headers: { Authorization: "Bearer sample" },
      url: "https://a.example/x?token=secret",
    }),
    {
      headers: { Authorization: "[redacted]" },
      url: "https://a.example/x?token=%5Bredacted%5D",
    },
  );
});
test("chat launch checks catch private links inside a message without rewriting public links", () => {
  const clean = "Review https://example.com/product?id=1 and https://example.com/creator";
  assert.equal(redact(clean), clean);
  const question = clean + "\nOffer https://user:pass@brand.example/brief?token=private&signature=signed";
  assert.deepEqual(redact({ question }), {
    question: clean + "\nOffer https://brand.example/brief?token=%5Bredacted%5D&signature=%5Bredacted%5D",
  });
});
test("single agents accept instructions or custom execution without batch hooks", async () => {
  const spec = { meta: { id: "example", name: "Example", description: "Test", version: "1" },
    input: z.string(), example: "hello", output: z.object({ answer: z.string() }) };
  const simple = defineAgent({ ...spec, meta: { ...spec.meta, instructions: "Reply" } });
  assert.deepEqual(simple.prepare("hello"), [{ label: "Example", input: "hello" }]);
  const answer = await simple.run("hello", { report: async () => {},
    assessWithTools: async request => { assert.equal(request.instructions, "Reply"); return { answer: "ok" }; } });
  assert.deepEqual(simple.finish([answer]), { answer: "ok" });
  assert.throws(() => simple.finish([]), /one result/);
  const custom = defineAgent({ ...spec, run: async input => ({ answer: input }) });
  assert.deepEqual(await custom.run("hello"), { answer: "hello" });
  await assert.rejects(custom.run(null));
  assert.throws(() => defineAgent({ ...spec, prepare: () => [] }), /both prepare and finish/);
});
