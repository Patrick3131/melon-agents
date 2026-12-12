import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { defineTool, type DynamicToolSet } from "eve/tools";
import {
  askWeb,
  formatWebAnswer,
  webAnswerToolDefinition,
  type WebAnswerParams,
  crawlReadToolDefinition,
  crawlToolDefinition,
  executeCrawl,
  executeCrawlRead,
  searchSearxng,
  searxngToolDefinition,
  type Crawl4AIConfig,
  type CrawlReadParams,
  type CrawlToolParams,
  type SearxngSearchParams,
} from "@melonlabs/melon-data";
import { nativeSchema } from "../../schema";
import type { NativeWebTool } from "../../web/types";
import { assertPublicWebUrl } from "../../web/public-url";
import { type ProviderConfig, serviceOrigin } from "../../config";

function sessionDirectory(root: string, sessionId: string) {
  return resolve(root, createHash("sha256").update(sessionId).digest("hex"));
}

async function containedPagePath(path: string | undefined, root: string) {
  if (!path || /^https?:\/\//i.test(path)) return path;
  const absolute = await realpath(resolve(root, path)).catch(() => undefined);
  if (!absolute)
    throw new Error(
      "Choose an exact saved path returned by this session's crawl.",
    );
  const location = relative(await realpath(root), absolute);
  if (
    !location ||
    isAbsolute(location) ||
    location === ".." ||
    location.startsWith(`..${sep}`)
  )
    throw new Error("Choose a saved page from this session.");
  return absolute;
}

export function crawlConfig(
  config: ProviderConfig,
  acquisition: boolean,
): Crawl4AIConfig {
  const baseUrl = serviceOrigin(config.crawlUrl!, "CRAWL4AI_BASE_URL");
  const settings = { baseUrl, apiToken: config.crawlToken, timeout: 70_000 };
  return {
    ...settings,
    raw: {
      ...settings,
      outputDir: ".",
      deepseekApiKey: config.deepseekKey,
      retention: {
        enabled: true,
        maxSessions: 20,
        maxAgeDays: 7,
        maxTotalMb: 512,
      },
      capabilities: { acquisition, interaction: false },
    },
  };
}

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
  if (config.crawlUrl) {
    const crawler = crawlConfig(config, true);
    // The upstream extension permits arbitrary host paths. Eve gives each session
    // its own evidence directory; callers can still opt out of saving.
    tools.push({
      name: crawlToolDefinition.name,
      description: crawlToolDefinition.description,
      inputSchema: nativeSchema({
        ...crawlToolDefinition.parameters,
        properties: {
          ...crawlToolDefinition.parameters.properties,
          save: {
            type: "boolean",
            description:
              "Save evidence for crawl_read in this session (default true).",
          },
        },
      }),
      async execute(input, scope, signal) {
        const cwd = sessionDirectory(config.crawlRoot, scope);
        await mkdir(cwd, { recursive: true, mode: 0o700 });
        const args = input as unknown as CrawlToolParams;
        if (typeof args.save === "string")
          throw new Error("The evidence directory belongs to this session.");
        await Promise.all(args.urls.map(assertPublicWebUrl));
        const result = await executeCrawl(args, crawler, {
          cwd,
          signal,
        });
        return {
          text: result.content.map((part) => part.text).join("\n"),
          evidence: result.details.evidence,
        };
      },
    });
    tools.push({
      name: crawlReadToolDefinition.name,
      description: crawlReadToolDefinition.description,
      inputSchema: nativeSchema(crawlReadToolDefinition.parameters),
      async execute(input, scope, signal) {
        const cwd = sessionDirectory(config.crawlRoot, scope);
        const args = input as CrawlReadParams;
        const path = await containedPagePath(args.path, cwd);
        const result = await executeCrawlRead(
          { ...args, path },
          { cwd, outputRoot: cwd, signal },
        );
        return { text: result.text, evidence: result.details.evidence };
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
