import { dataToolMetadata } from "./metadata";
import { randomUUID } from "node:crypto";
import { defineTool, type DynamicToolSet } from "eve/tools";
import {
  executeWebAnswer,
  WebAnswerClientError,
  webAnswerFailure,
  webAnswerToolDefinition,
  type WebAnswerParams,
} from "@melonlabs/melon-data";
import type { NativeWebTool } from "../../web/types";
import { type ProviderConfig, serviceOrigin } from "../../config";
import { sessionDirectory, crawlTools } from "./crawl";

type MelonTool = ReturnType<typeof dataToolMetadata> & {
  execute(
    input: Record<string, unknown>,
    scope: string,
    signal?: AbortSignal,
  ): Promise<unknown>;
};

function melonDefinitions(config: ProviderConfig): MelonTool[] {
  const tools: MelonTool[] = [];
  if (config.discoveryUrl) {
    const origin = serviceOrigin(config.discoveryUrl, "DISCOVERY_BASE_URL");
    tools.push({
      ...dataToolMetadata(webAnswerToolDefinition),
      async execute(input, _scope, signal) {
        try {
          return await executeWebAnswer(input as unknown as WebAnswerParams, {
            env: { DISCOVERY_BASE_URL: origin },
            signal,
          });
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof WebAnswerClientError) error.message = webAnswerFailure(error).text;
          throw error;
        }
      },
    });
  }
  for (const { execute, ...tool } of crawlTools(config, { interaction: false })) {
    tools.push({
      ...tool,
      async execute(input, scope, signal) {
        const result = await execute(input, scope, signal);
        const text = "text" in result ? result.text : result.content.map(part => part.text).join("\n");
        return { text, evidence: result.details.evidence };
      },
    });
  }
  return tools;
}

export function scopedMelonWebTools(
  config: ProviderConfig,
  scope: string,
  signal?: AbortSignal,
): NativeWebTool[] {
  // Keep the host directory out of transcripts. An opaque name belongs to
  // this tool set only, and the original realpath check still runs on read.
  const paths = new Map<string,string>();
  const root = sessionDirectory(config.crawlRoot,scope);
  function hidePaths(value:unknown) {
    return JSON.parse(JSON.stringify(value,(_key,v)=>{
      if (typeof v !== "string" || !v.includes(root)) return v;
      return v.split(root).map((part,i)=>{
        if (!i) return part;
        const suffix = part.match(/^[/A-Za-z0-9_.-]*/)?.[0] ?? "";
        const file = root + suffix;
        const ref = paths.get(file) ?? "saved-" + randomUUID();
        paths.set(file,ref);
        return ref + part.slice(suffix.length);
      }).join("");
    }));
  }
  return melonDefinitions(config).map(
    ({ name, description, inputSchema, execute }) => ({
      name, description, inputSchema,
      async execute(input) {
        if (name === "crawl_read" && typeof input.path === "string" && !/^https?:\/\//i.test(input.path)) {
          const path = [...paths].find(([,id])=>id===input.path)?.[0];
          if (!path) throw new Error("Choose a saved path from this session.");
          input = {...input,path};
        }
        const value = await execute(input,scope,signal);
        return name === "crawl" || name === "crawl_read" ? hidePaths(value) : value;
      },
    }),
  );
}

export function melonWebTools(config: ProviderConfig): DynamicToolSet {
  return Object.fromEntries(
    melonDefinitions(config).map(
      ({ name, description, inputSchema, execute }) => [
        name,
        defineTool({
          description,
          inputSchema,
          // Eve stores the full result for provenance. Pi already renders the
          // extracted ranges in text, so avoid sending their bodies twice.
          ...(name === "crawl" || name === "crawl_read" ? {
            toModelOutput(output: unknown) {
              const { text, evidence } = output as { text: string; evidence: { nextCall?: unknown } };
              return evidence.nextCall
                ? { type: "json" as const, value: { text, nextCall: evidence.nextCall } }
                : { type: "text" as const, value: text };
            },
          } : {}),
          execute: (input, ctx) =>
            execute(input, ctx.session.id, ctx.abortSignal),
        }),
      ],
    ),
  );
}
