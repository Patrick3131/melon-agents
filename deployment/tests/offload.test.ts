import test from "node:test";
import assert from "node:assert/strict";
import { offloadResearch } from "@melon/agent-runtime/offload";
import { Bash } from "just-bash";
import type { SandboxSession } from "eve/sandbox";
import type { ToolModelOutputContext } from "eve/tools";

test("Eve offload handles UTF-8 bytes, keeps files readable and evicts old results in JustBash", async () => {
  const shell = new Bash();
  const directory = "/tmp/.eve/tool-results";
  const sandbox: Pick<SandboxSession, "run" | "writeTextFile" | "removePath"> = {
    run: ({ command }) => shell.exec(command),
    async writeTextFile({ path, content }) {
      await shell.fs.mkdir(directory, { recursive: true });
      await shell.fs.writeFile(path, content);
    },
    async removePath({ path }) { await shell.fs.rm(path); },
  };
  const context: ToolModelOutputContext = {
    callId: "test", toolName: "probe",
    getSandbox: async () => sandbox as SandboxSession,
    defaultModelOutput: value => ({ type: "json", value }),
  };
  const small = { content: "ü".repeat(9900) };
  assert.deepEqual(await offloadResearch(small, context), { type: "json", value: small });
  const large = { content: "ü".repeat(10000) + "tail" };
  const fallback = await offloadResearch(large, { ...context, getSandbox: async () => undefined });
  assert.deepEqual(fallback, { type: "json", value: large });
  await shell.fs.mkdir(directory, { recursive: true });
  for (let i = 0; i < 100; i++) await shell.fs.writeFile(directory + "/old-" + i, "old");
  const result = await offloadResearch(large, context);
  assert.equal(result.type, "text");
  assert.match(String(result.value), /probe-test\.json/);
  assert.equal((await shell.fs.readdir(directory)).length, 100);
  assert.deepEqual(JSON.parse(await shell.fs.readFile(directory + "/probe-test.json")), large);
});
