import test from "node:test";
import assert from "node:assert/strict";
import { bindWebTool } from "../tools/web/bind";

function fixture() {
  let allowed = true;
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const run = async () => {
    started.resolve();
    await finish.promise;
    return {
      rows: ["https://example.com", "https://example.com/?token=private", "file:///private"].map(url =>
        ({ url, title: "Result", excerpt: "Public" })),
      content: "See https://example.com/?token=private",
    };
  };
  const tool = bindWebTool({ group: "web", name: "lookup", description: "Search", inputSchema: {}, run }, () => allowed);
  const execute = async () => tool.execute({}, {
    session: { id: "session", parent: {} }, abortSignal: new AbortController().signal,
  } as Parameters<typeof tool.execute>[1]);
  return { execute, started: started.promise, finish: finish.resolve, revoke() { allowed = false; } };
}

test("revoked research access blocks an in-flight result", async () => {
  const request = fixture();
  const result = request.execute();
  await request.started;
  request.revoke();
  request.finish();
  await assert.rejects(result, /access changed/);
});

test("only persistable links are returned and inline credentials are masked", async () => {
  const request = fixture();
  request.finish();
  const data = JSON.stringify(await request.execute());
  assert.match(data, /Public/);
  assert.doesNotMatch(data, /private|file:/);
  assert.equal(JSON.parse(data).rows.length, 1);
});
