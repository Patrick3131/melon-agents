import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { providerConfig } from "../src/config";
import { researchTools } from "../src/research";
import { withWebTools } from "../src/web";

const url = "https://93.184.216.34/team";
const config = providerConfig({ MELON_CRAWL_URL: "https://crawler.example" });

test("assessment and research share the same crawl provider definitions", async () => {
  const research = researchTools(config);
  await withWebTools("example", async tools => {
    for (const name of ["crawl", "crawl_read"]) {
      const assessment = tools.find(t => t.name === name)!;
      const specialist = research.find(t => t.name === name)!;
      assert.deepEqual(assessment.inputSchema, specialist.inputSchema);
      assert.equal(assessment.description, specialist.description);
    }
    assert.ok(!tools.some(t => t.name === "crawl_interact"));
    assert.ok(research.some(t => t.name === "crawl_interact"));
  }, config);
});

test("crawl tools follow the configured web provider", () => {
  for (const settings of [providerConfig({}), { ...config, webProvider: "monid" }])
    assert.ok(!researchTools(settings).some(t => t.name.startsWith("crawl")));
  const tools = researchTools(config).filter(t => t.name.startsWith("crawl"));
  assert.deepEqual(tools.map(t => t.name), ["crawl", "crawl_read", "crawl_interact"]);
  assert.ok(tools.every(t => t.group === "web"));
});

test("Eve receives crawl input guidance without calling the provider", async t => {
  const root = await mkdtemp(join(tmpdir(), "research-input-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fetcher = t.mock.method(globalThis, "fetch", async () => { throw Error("Unexpected request"); });
  const crawl = researchTools({ ...config, crawlRoot: root }).find(tool => tool.name === "crawl")!;
  assert.match(crawl.description, /web_answer/);
  const result = await crawl.run({ urls: [url, url], deepCrawl: { maxDepth: 1 } }, AbortSignal.timeout(6000), undefined, "input");
  assert.deepEqual(result.rows, []);
  assert.match(result.note ?? "", /exactly one start URL/);
  assert.equal(fetcher.mock.callCount(), 0);
});

test("saved pages survive tool resolution but remain private to one specialist session", async t => {
  const root = await mkdtemp(join(tmpdir(), "research-pages-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fetcher = t.mock.method(globalThis, "fetch", async () => Response.json({
    success: true, results: [{ url, success: true, status_code: 200, metadata: { title: "Team" },
      markdown: "Contact creator marketing at team@example.com. ".repeat(360) + "tail-marker-812" }],
  }));
  function run(name: string, input: Record<string, unknown>, scope = "one") {
    const tool = researchTools({ ...config, crawlRoot: root }).find(t => t.name === name)!;
    return tool.run(input, AbortSignal.timeout(6000), undefined, scope);
  }
  const first = await run("crawl", { urls: [url] });
  const path = first.rows[0].excerpt.match(/^Saved page: (.+)/)?.[1];
  assert.ok(path);
  const full = await run("crawl_read", { path, mode: "full", maxChars: 30000 });
  assert.ok(full.rows[0].excerpt.indexOf("tail-marker-812") > 12000);
  const read = await run("crawl_read", { path, maxChars: 1500 });
  assert.equal(read.rows[0].url, url);
  assert.match(read.rows[0].excerpt, /team@example.com/);
  assert.ok(!JSON.stringify([first, read]).includes(root));
  assert.ok(read.next);
  const next = await run("crawl_read", JSON.parse(read.next));
  assert.equal(next.rows[0].url, url);
  assert.deepEqual((await run("crawl_read", { url }, "two")).rows, []);
  await assert.rejects(run("crawl_read", { path }, "two"), /this session/);
  await assert.rejects(run("crawl_read", { path: "../" }), /this session/);
  await assert.rejects(run("crawl_interact", { url, save: "../" }), /directory/);
  await assert.rejects(run("crawl_interact", { url: "http://127.0.0.1/" }), /public/);
  assert.equal(fetcher.mock.callCount(), 1);
});

test("unconfirmed interaction is never automatically replayed", async t => {
  const root = await mkdtemp(join(tmpdir(), "research-interact-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fetcher = t.mock.method(globalThis, "fetch", async () => { throw Error("disconnected"); });
  const tool = researchTools({ ...config, crawlRoot: root }).find(t => t.name === "crawl_interact")!;
  await assert.rejects(tool.run({ url, actions: [{ type: "scroll", y: 100 }] },
    AbortSignal.timeout(6000), undefined, "one"), /unconfirmed|replay/i);
  assert.equal(fetcher.mock.callCount(), 1);
});

test("multi-page previews keep saved evidence available without repeating full pages", async t => {
  const root = await mkdtemp(join(tmpdir(), "research-batch-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const urls = [url, url + "-two"];
  t.mock.method(globalThis, "fetch", async () => Response.json({
    success: true, results: urls.map((url, i) => ({
      url, success: true, status_code: 200, metadata: { title: "Team " + i },
      markdown: ("Marketing office " + i + " handles partnerships. ").repeat(130),
    })),
  }));
  const tools = researchTools({ ...config, crawlRoot: root });
  const batch = await tools.find(t => t.name === "crawl")!.run({ urls }, AbortSignal.timeout(6000), undefined, "batch");
  assert.equal(batch.rows.length, 2);
  assert.ok(batch.content && batch.content.length <= 1200);
  const inline = await tools.find(t => t.name === "crawl")!.run(
    { urls, save: false, returnMode: "inline" }, AbortSignal.timeout(6000), undefined, "unsaved",
  );
  assert.ok(inline.content && inline.content.length > 1200);
  assert.match(inline.content, /Marketing office 1/);
  assert.ok(inline.rows.every(row => !row.excerpt.includes("Saved page:")));
  for (const [i, row] of batch.rows.entries()) {
    const path = row.excerpt.match(/^Saved page: (.+)/)?.[1];
    assert.ok(path);
    const read = await tools.find(t => t.name === "crawl_read")!.run({ path }, AbortSignal.timeout(6000), undefined, "batch");
    assert.ok(read.rows[0].excerpt.includes("Marketing office " + i));
  }
});

test("Eve receives one copy of page text and can continue a saved read", async () => {
  const { melonWebTools } = await import("../src/research-web");
  const tools = melonWebTools(config);
  const text = "verified passage ".repeat(1000);
  const nextCall = { path: "saved.md", charOffset: text.length };
  for (const name of ["crawl", "crawl_read"]) {
    const evidence = { ranges: [{ text }], nextCall };
    const tool = tools[name] as unknown as { toModelOutput: (raw: unknown) => unknown };
    const raw = { text, evidence };
    assert.deepEqual(await tool.toModelOutput(raw), { type: "json", value: { text, nextCall } });
    assert.equal(raw.evidence.ranges[0].text, text);
    assert.deepEqual(await tool.toModelOutput({ text, evidence: {} }), { type: "text", value: text });
  }
});
