import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { simulateStreamingMiddleware, wrapLanguageModel, type LanguageModel } from "ai";
import { z } from "zod";
import { codexEnvironment, codexExecutable } from "./config";

const reply = z.strictObject({ text: z.string(), tool: z.string(), arguments: z.string() });
type Model = Extract<LanguageModel, { specificationVersion: "v4" }>;

// Codex chooses one step. Eve validates the arguments and runs any authorized tool.
// Never give the CLI the application's working directory, provider keys or MCP config.
async function request(model: string, effort: string, input: string, signal?: AbortSignal) {
  const cwd = await mkdtemp(join(tmpdir(), "melon-codex-"));
  try {
    await writeFile(join(cwd, "schema.json"), JSON.stringify(z.toJSONSchema(reply)));
    const args = [
      "exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
      "--sandbox", "read-only", "--model", model, "-c", "model_reasoning_effort=" + JSON.stringify(effort),
      "-c", 'web_search="disabled"', "-c", 'forced_login_method="chatgpt"',
      ...["shell_tool", "multi_agent", "apps", "plugins", "hooks", "image_generation", "view_image"]
        .flatMap(feature => ["--disable", feature]),
      "--output-schema", "schema.json", "--output-last-message", "reply.json", "-",
    ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(codexExecutable(), args, {
        cwd, env: codexEnvironment(), signal, timeout: 300000, stdio: ["pipe", "ignore", "ignore"],
      });
      child.once("error", reject);
      child.stdin.on("error", reject);
      child.once("close", code => code === 0 ? resolve() :
        reject(Error("Codex failed. Check codex login status, model access and CLI version.")));
      child.stdin.end(input);
    });
    return reply.parse(JSON.parse(await readFile(join(cwd, "reply.json"), "utf8")));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function codexModel(modelId: string, effort: string, run = request) {
  const model: Model = {
    specificationVersion: "v4", provider: "codex", modelId, supportedUrls: {},
    async doGenerate({ prompt, tools, toolChoice, abortSignal, responseFormat }) {
      const allowed = (tools ?? []).filter(t => t.type === "function" && toolChoice?.type !== "none" &&
        (toolChoice?.type !== "tool" || t.name === toolChoice.toolName));
      const result = await run(modelId, effort, [
        "Respond as the assistant in the supplied conversation. Respect the system messages.",
        "Use only the supplied functions. Never execute commands or inspect local resources yourself.",
        "For a function call set tool to its exact name, arguments to a JSON object string and text to empty.",
        "Otherwise put the final response in text and leave tool and arguments empty.",
        JSON.stringify({ prompt, tools: allowed, toolChoice, responseFormat }),
      ].join("\n"), abortSignal);
      if (result.tool && !allowed.some(t => t.name === result.tool)) throw Error("Unknown Codex tool");
      if (!result.tool && (!result.text || toolChoice?.type === "required" || toolChoice?.type === "tool"))
        throw Error("Missing required Codex response");
      if (result.tool) z.record(z.string(), z.unknown()).parse(JSON.parse(result.arguments));
      return {
        content: result.tool
          ? [{ type: "tool-call", toolCallId: randomUUID(), toolName: result.tool, input: result.arguments }]
          : [{ type: "text", text: result.text }],
        finishReason: { unified: result.tool ? "tool-calls" : "stop", raw: undefined },
        usage: {
          inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: undefined, text: undefined, reasoning: undefined },
        },
        warnings: [],
      };
    },
    doStream() { throw Error("Use the Codex streaming middleware"); },
  };
  return wrapLanguageModel({ model, middleware: simulateStreamingMiddleware() });
}
