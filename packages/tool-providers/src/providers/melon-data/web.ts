import { dataToolMetadata } from "./metadata";
import { randomUUID } from "node:crypto";
import { sep } from "node:path";
import { defineTool, offloadContent, type DynamicToolEntry } from "eve/tools";
import {
  executeWebAnswer,
  WebAnswerClientError,
  webAnswerFailure,
  webAnswerToolDefinition,
  type CrawlEvidence, type ReadEvidence, type WebAnswerParams,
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

function melonDefinitions(config: ProviderConfig, sessionPaths = false): MelonTool[] {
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
        const defaults = sessionPaths && tool.name === "crawl" && input.returnMode === undefined
          ? { returnMode: "inline", maxCharsPerPage: 4000, includeLinks: !input.fallback }
          : {};
        const result = await execute({ ...defaults, ...input }, scope, signal);
        const text = "text" in result ? result.text : result.content.map(part => part.text).join("\n");
        const output = { text, evidence: result.details.evidence };
        if (!sessionPaths) return output;
        // Eve resolves dynamic tools anew between turns. Use a relative path
        // inside this session rather than an in-memory alias or a host path.
        const prefix = sessionDirectory(config.crawlRoot, scope) + sep;
        return JSON.parse(JSON.stringify(output, (_key, value) =>
          typeof value === "string" ? value.replaceAll(prefix, "") : value));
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

// These are schema-backed tools. Eve also accepts provider-native search entries without a schema.
export type ResearchTools = Readonly<Record<string, Extract<DynamicToolEntry, { inputSchema: unknown }>>>;

export function melonWebTools(config: ProviderConfig) {
  return Object.fromEntries(
    melonDefinitions(config, true).map(
      ({ name, description, inputSchema, execute }) => [
        name,
        defineTool({
          description,
          inputSchema,
          // Eve stores the full result for provenance. Pi already renders the
          // extracted ranges in text, so avoid sending their bodies twice.
          toModelOutput: name === "crawl" || name === "crawl_read" ? offloadContent({
            fallback: "summary",
            toModelOutput(output: unknown) {
              const { text, evidence } = output as { text: string; evidence: CrawlEvidence | ReadEvidence };
              if ("pages" in evidence) {
                const pages = evidence.pages.map(page => ({
                  finalUrl: page.finalUrl, retrievedAt: page.acquiredAt, truncated: page.delivery?.omitted ?? true,
                  usability: page.usability,
                  path: page.views.find(view => view.kind === "requested")?.path ?? null,
                }));
                return { type: "json" as const, value: { text, pages } };
              }
              return evidence.nextCall
                ? { type: "json" as const, value: { text, nextCall: evidence.nextCall } }
                : { type: "text" as const, value: text };
            },
          }) : offloadContent(),
          execute: (input, ctx) =>
            execute(input, ctx.session.id, ctx.abortSignal),
        }),
      ] as const,
    ),
  );
}
