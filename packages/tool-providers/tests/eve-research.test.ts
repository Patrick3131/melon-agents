import assert from "node:assert/strict";
import test from "node:test";
import { melonResearchTools, providerConfig } from "../src/research-web";

test("Eve exposes only configured, selected public research groups", () => {
  const config = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.invalid" });
  assert.deepEqual(Object.keys(melonResearchTools(["reddit"], config)), ["reddit"]);
  const tools = melonResearchTools(["youtube", "web"], config);
  assert.deepEqual(Object.keys(tools).sort(), [
    "web_answer", "youtube_channel", "youtube_search", "youtube_transcript", "youtube_video",
  ]);
  assert.deepEqual(melonResearchTools(["reddit", "youtube"], providerConfig({})), {});
  for (const tool of Object.values(tools)) {
    assert.ok(tool.description);
    assert.ok("type" in tool.inputSchema && tool.inputSchema.type === "object");
  }
});

test("Eve and Pi share the Reddit preview while workflows keep full discussions", async t => {
  const { formatReddit } = await import("@melonlabs/melon-data");
  const config = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.invalid" });
  const tool = melonResearchTools(["reddit"], config).reddit as unknown as {
    execute: (input: object, ctx: object) => Promise<Parameters<typeof formatReddit>[0]>;
    toModelOutput: (raw: unknown) => Promise<{ value: string }>;
  };
  t.mock.method(globalThis, "fetch", async () => Response.json({
    schema_version: "reddit.v1", source: "reddit_oauth",
    posts: [{ title: "Test", body: "detail ".repeat(600) + "raw-only", url: "https://example.com/a" }],
  }));
  const raw = await tool.execute({ action: "search", query: "test" }, { abortSignal: AbortSignal.timeout(2000) });
  assert.match(JSON.stringify(raw), /raw-only/);
  const preview = (await tool.toModelOutput(raw)).value;
  assert.equal(preview, formatReddit(raw));
  assert.doesNotMatch(preview, /raw-only/);
});

test("native Eve offloads large model projections in session scratch while keeping source evidence intact", async () => {
  const { Bash } = await import("just-bash");
  const shell = new Bash();
  const sandbox = {
    async writeTextFile({ path, content }: { path: string; content: string }) {
      await shell.fs.mkdir("/tmp/.eve/tool-results", { recursive: true });
      await shell.fs.writeFile(path, content);
    },
    run: ({ command }: { command: string }) => shell.exec(command),
  };
  const tools = melonResearchTools(["youtube", "web", "social", "reddit"],
    providerConfig({ DISCOVERY_BASE_URL: "https://discovery.invalid" }));
  for (const tool of Object.values(tools)) assert.ok("toModelOutput" in tool && typeof tool.toModelOutput === "function");
  const { toModelOutput: project } = tools.youtube_transcript as unknown as {
    toModelOutput(value: object, context?: object): Promise<{ type: string; value: string }>;
  };
  const small = { transcript: { video_id: "example", text: "Brief" } };
  const large = { transcript: { ...small.transcript, text: "語".repeat(9000), next_start_ms: 90000 } };
  assert.deepEqual(await project(small), { type: "json", value: small });
  assert.match((await project(large)).value, /could not be saved/);
  const output = await project(large, {
    toolName: "youtube_transcript", callId: "test", getSandbox: async () => sandbox,
    defaultModelOutput: (value: object) => ({ type: "json", value }),
  });
  assert.equal(output.type, "text");
  assert.ok(output.value.length < 500);
  const path = output.value.match(/\/tmp\/\.eve\/tool-results\/[^ ]+\.json/)?.[0];
  assert.ok(path);
  assert.deepEqual(JSON.parse(await shell.fs.readFile(path)), large);
});
