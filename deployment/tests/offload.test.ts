import test from "node:test";
import assert from "node:assert/strict";
import { offloadResearch } from "@melon/agent-runtime/offload";
import { Bash } from "just-bash";
import type { SandboxSession } from "eve/sandbox";
import type { ToolModelOutputContext } from "eve/tools";

test("large research results remain readable in a populated JustBash sandbox", async () => {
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
  const large = { content: "ü".repeat(50000) };
  await shell.fs.mkdir(directory, { recursive: true });
  await shell.fs.writeFile(directory + "/existing.json", "{}");
  const result = await offloadResearch(large, context);
  assert.equal(result.type, "text");
  const path = String(result.value).match(/\/tmp\/\.eve\/tool-results\/[\w.-]+\.json/)?.[0];
  assert.ok(path);
  assert.deepEqual(JSON.parse(await shell.fs.readFile(path)), large);
});
