import assert from "node:assert/strict";
import test from "node:test";
import { providerConfig } from "../src/config";
import { researchTools } from "../src/research";

const contact = (env: NodeJS.ProcessEnv) =>
  researchTools(providerConfig(env)).find(t => t.group === "contact");
const key = "test-secret-value";
const tool = contact({ HUNTER_API_KEY: key })!;
const signal = AbortSignal.timeout(30000);
const person = {
  first_name: "Mia", last_name: "Example", position: "Creator Partnerships",
  value: "mia@example.com", provenance: "found", verification: { status: "valid" },
  sources: [{ uri: "https://example.com/team" }],
  linkedin: "https://www.linkedin.com/in/mia-example?tracking=removed",
  phone_number: "private-number",
};

test("Hunter is optional and independent of web and ads selection", () => {
  assert.equal(contact({}), undefined);
  assert.equal(tool.name, "contact_enrichment");
  assert.equal(contact({ TOOL_PROVIDER: "monid", HUNTER_API_KEY: key })?.name, tool.name);
  assert.ok(!JSON.stringify(tool).includes(key));
});

test("domain lookup limits fields and keeps the key out of URLs and evidence", async t => {
  const request = t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin + url.pathname, "https://api.hunter.io/v2/domain-search");
    assert.equal(url.searchParams.get("department"), null);
    assert.equal(url.searchParams.get("provenance"), "found");
    assert.ok(!url.href.includes(key));
    assert.equal(new Headers(init.headers).get("x-api-key"), key);
    assert.equal(init.redirect, "error");
    return Response.json({ data: { emails: [person] } });
  });
  for (const args of [{ domain: "https://example.com" }, { domain: "example.com", brief: "secret" }])
    assert.deepEqual((await tool.run(args, signal)).rows, []);
  assert.equal(request.mock.callCount(), 0);
  const result = await tool.run({ domain: "example.com" }, signal);
  assert.equal(result.provider, "hunter");
  assert.equal(result.rows[0].url, "https://example.com/team");
  assert.match(result.rows[0].excerpt, /mia@example.com/);
  assert.doesNotMatch(JSON.stringify(result), /private-number|tracking|test-secret/);
});

test("department filters are optional and normalized for lookup and billing", async t => {
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.searchParams.get("department"), "executive,hr");
    return Response.json({ data: { emails: [] } });
  });
  const charges: string[] = [];
  await tool.run({ domain: "example.com", departments: ["hr", "executive", "hr"] }, signal,
    undefined, undefined, async key => { charges.push(key); return true; });
  assert.deepEqual(charges, ["example.com/department=executive,hr"]);
});

test("named search falls back to LinkedIn for inferred, unverified or unrelated email", async t => {
  let data: object = {};
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.pathname, "/v2/email-finder");
    assert.equal(url.searchParams.get("full_name"), "Mia Example");
    return Response.json({ data });
  });
  const lookup = () => tool.run({ domain: "example.com", full_name: "Mia Example" }, signal);
  for (const change of [{ provenance: "inferred" }, { verification: { status: "accept_all" } },
    { sources: [] }, { email: "private@other.com" }, { email: null, value: null }]) {
    data = { ...person, email: person.value, ...change };
    const result = await lookup();
    assert.equal(result.rows[0].url, "https://www.linkedin.com/in/mia-example");
    assert.doesNotMatch(JSON.stringify(result), /@/);
  }
  data = { linkedin_url: "https://linkedin.com.example.com/in/mia" };
  assert.deepEqual((await lookup()).rows, []);
});

test("provider errors leave a useful gap without echoing private data", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(key, { status: 429 }));
  const result = await tool.run({ domain: "example.com" }, signal);
  assert.deepEqual(result.rows, []);
  assert.match(result.note!, /LinkedIn/);
  assert.ok(!JSON.stringify(result).includes(key));
});
