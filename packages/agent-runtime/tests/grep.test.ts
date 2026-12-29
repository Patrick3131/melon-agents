import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { Bash, defineCommand } from "just-bash";
import { sandboxTools } from "@melon/agent-runtime/sandbox-tools";

test("the installed Just Bash returns actual surrounding rows for overlapping matches", async () => {
  const sh = new Bash({
    cwd: "/workspace",
    files: { "/workspace/a note.md": "before\nmatch A\nbetween\nmatch B\nafter\n", "/outside": "secret" },
    // The Eve Just Bash provider adds this realpath command to its sandbox.
    customCommands: [defineCommand("realpath", async (argv, ctx) => ({
      stdout: await ctx.fs.realpath(argv.at(-1)!) + "\0", stderr: "", exitCode: 0,
    }))],
  });
  const sandbox = {
    resolvePath: (path: string) => resolve("/workspace", path),
    run: ({ command }: { command: string }) => sh.exec(command),
    readFile: async ({ path }: { path: string }) => new Response(await sh.fs.readFile(path)).body,
  };
  const ctx = { getSandbox: async () => sandbox, abortSignal: AbortSignal.timeout(6000) } as unknown as Parameters<typeof sandboxTools.grep.execute>[1];
  const result = await sandboxTools.grep.execute({ context: 1, outputMode: "content", pattern: "match" }, ctx);
  assert.ok(!(Symbol.asyncIterator in result));
  assert.equal(result.matchCount, 2);
  assert.deepEqual(result.content.split("\n").map(row => row.replace("/workspace/a note.md", "")),
    ["-1-before", ":2:match A", "-3-between", ":4:match B", "-5-after"]);
  await assert.rejects(async () => sandboxTools.grep.execute({ pattern: "secret", context: 1, path: "../outside" }, ctx), /must not contain/);
});
