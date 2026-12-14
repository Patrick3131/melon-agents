import { randomUUID } from "node:crypto";
import { defineTool, type DynamicToolSet } from "eve/tools";
import {
  askWeb,
  formatWebAnswer,
  webAnswerToolDefinition,
  type WebAnswerParams,
  searchSearxng,
  searxngToolDefinition,
  type SearxngSearchParams,
} from "@melonlabs/melon-data";
import { nativeSchema } from "../../schema";
import type { NativeWebTool } from "../../web/types";
import { type ProviderConfig, serviceOrigin } from "../../config";
import { sessionDirectory, crawlTools } from "./crawl";

type MelonTool = Omit<NativeWebTool, "execute" | "inputSchema"> & {
  inputSchema: ReturnType<typeof nativeSchema>;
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
      name: webAnswerToolDefinition.name,
      description: webAnswerToolDefinition.description,
      inputSchema: nativeSchema(webAnswerToolDefinition.parameters),
      async execute(input, _scope, signal) {
        const started = Date.now();
        const answer = await askWeb(input as unknown as WebAnswerParams, {
          env: { DISCOVERY_BASE_URL: origin },
          signal,
        });
        return formatWebAnswer(answer, Date.now() - started);
      },
    });
  }
  if (config.searxngUrl) {
    const origin = serviceOrigin(config.searxngUrl, "SEARXNG_URL");
    tools.push({
      name: searxngToolDefinition.name,
      description: searxngToolDefinition.description,
      inputSchema: nativeSchema(searxngToolDefinition.parameters),
      async execute(input, _scope, signal) {
        const { max_results, time_range, ...rest } = input;
        const params = {
          ...rest,
          maxResults: max_results,
          timeRange: time_range,
        } as SearxngSearchParams;
        const response = await searchSearxng(params, {
          env: { SEARXNG_URL: origin },
          signal,
        });
        return response.text;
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
          execute: (input, ctx) =>
            execute(input, ctx.session.id, ctx.abortSignal),
        }),
      ],
    ),
  );
}
