import assert from "node:assert/strict";
import test from "node:test";
import { providerConfig } from "../src/config";
import { researchTools } from "../src/research";

const key = "dummy-private-key";
const email = "creator@example.com";
const evidence = [{ url: "https://example.com/contact", title: "Partnerships", excerpt: "Email: " + email + "." }];
const tools = researchTools(providerConfig({ CHEAP_VERIFIER_API_KEY: key }));
const tool = tools.find(t => t.name === "verify_email")!;
const run = () => tool.run({ email }, AbortSignal.timeout(5000), evidence);

test("verification works independently of enrichment and requires exact sourced addresses", async t => {
  assert.ok(!tools.some(t => t.name === "contact_enrichment"));
  assert.ok(!researchTools(providerConfig({})).some(t => t.name === "verify_email"));
  const request = t.mock.method(globalThis, "fetch", async () => { throw Error("unexpected lookup"); });
  for (const address of ["private@example.com", "ator@example.com", "invalid"]) {
    assert.deepEqual((await tool.run({ email: address }, AbortSignal.timeout(500), evidence)).rows, []);
  }
  assert.deepEqual((await tool.run({ email }, AbortSignal.timeout(500))).rows, []);
  assert.equal(request.mock.callCount(), 0);
});

test("polls a pending job without submitting a second paid validation", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, "https://api.cheapverifier.com");
    assert.ok(!url.href.includes(key));
    assert.equal(new Headers(init.headers).get("x-api-key"), key);
    assert.equal(init.redirect, "error");
    if (++calls === 1) {
      assert.equal(url.searchParams.get("mode"), "advanced");
      assert.equal(url.searchParams.get("email"), email);
      return Response.json({ data: { fileId: "job_1" } }, { status: 202 });
    }
    assert.equal(url.pathname, "/v1/email-validation/status/job_1");
    assert.equal(url.search, "");
    return Response.json({ data: { email, outcome: "valid" } });
  });
  assert.match((await run()).rows[0].excerpt, /valid/);
  assert.equal(calls, 2);
});

test("invalid, catch-all and unknown mailboxes remain distinct", async t => {
  let data: object;
  t.mock.method(globalThis, "fetch", async () => Response.json({ data }));
  for (const outcome of ["invalid", "unknown", "catch_all", "valid"]) {
    data = { email, outcome, isCatchAll: outcome === "valid" };
    const result = await run();
    assert.equal(result.rows[0].title, "Cheap Verifier · " + (outcome === "valid" ? "catch_all" : outcome));
  }
});

test("refuses mismatches, malformed jobs and credit errors without leaking response data", async t => {
  let response: Response;
  t.mock.method(globalThis, "fetch", async () => response);
  for (response of [
    Response.json({ data: { email: "other@example.com", outcome: "valid" } }),
    Response.json({ status: "pending", fileId: "../other" }),
    new Response(key, { status: 402 }),
  ]) {
    const result = await run();
    assert.deepEqual(result.rows, []);
    assert.match(result.note!, /unverified/);
    assert.ok(!JSON.stringify(result).includes(key));
  }
});

test("only reserve a charge after evidence and deduplicate normalized email", async t => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { email, outcome: "valid" } }));
  const keys = new Set<string>();
  const reserve = async (id: string) => {
    if (keys.has(id)) return false;
    keys.add(id);
    return true;
  };
  const signal = AbortSignal.timeout(2000);
  await tool.run({ email }, signal, [], undefined, reserve);
  assert.equal(keys.size, 0);
  const first = await tool.run({ email }, signal, evidence, undefined, reserve);
  const second = await tool.run({ email: email.toUpperCase() }, signal, evidence, undefined, reserve);
  assert.equal(first.rows.length, 1);
  assert.match(second.note!, /already requested/);
  assert.equal(request.mock.callCount(), 1);
});
