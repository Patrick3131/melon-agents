import { dataToolMetadata } from "./metadata";
import { createHash } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  crawlToolDefinition, crawlInteractToolDefinition, crawlReadToolDefinition,
  CrawlValidationError, executeCrawl, executeCrawlInteract, executeCrawlRead,
  type Crawl4AIConfig, type CrawlReadParams, type CrawlToolParams, type CrawlInteractParams,
} from "@melonlabs/melon-data";
import { type ProviderConfig, serviceOrigin } from "../../config";
import { assertPublicWebUrl } from "../../web/public-url";
import type { ResearchTool } from "../../research/types";

export function sessionDirectory(root: string, sessionId: string) {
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
  // Keep the configured root spelling even when the OS canonicalizes /var or /tmp.
  return resolve(root, location);
}

export function crawlConfig(
  config: ProviderConfig,
  acquisition: boolean,
  interaction = false,
): Crawl4AIConfig {
  const baseUrl = serviceOrigin(config.crawlUrl!, "MELON_CRAWL_URL");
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
      capabilities: { acquisition, interaction },
    },
  };
}

function crawlParameters(tool: typeof crawlToolDefinition | typeof crawlInteractToolDefinition | typeof crawlReadToolDefinition) {
  if (tool === crawlReadToolDefinition) return tool.parameters;
  return {
    ...tool.parameters,
    additionalProperties: false,
    properties: {
      ...tool.parameters.properties,
      save: { type: "boolean", description: "Save for crawl_read in this session (default true)." },
    },
  };
}

async function fetchPages(
  config: ProviderConfig, scope: string, input: Record<string, unknown>, signal?: AbortSignal,
  interact = false,
) {
  if (input.save !== undefined && typeof input.save !== "boolean")
    throw Error("The evidence directory belongs to this session.");
  const cwd = sessionDirectory(config.crawlRoot, scope);
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  const crawler = crawlConfig(config, true, interact);
  if (interact) {
    const params = input as unknown as CrawlInteractParams;
    await assertPublicWebUrl(params.url);
    return executeCrawlInteract(params, crawler, { cwd, signal });
  }
  const params = input as unknown as CrawlToolParams;
  await Promise.all(params.urls.map(assertPublicWebUrl));
  return executeCrawl(params, crawler, { cwd, signal });
}

async function readPage(config: ProviderConfig, scope: string, input: Record<string, unknown>, signal?: AbortSignal) {
  const cwd = sessionDirectory(config.crawlRoot, scope);
  const params = input as CrawlReadParams;
  const path = await containedPagePath(params.path, cwd);
  return executeCrawlRead({ ...params, path }, { cwd, outputRoot: cwd, signal });
}

// The host chooses whether interaction is allowed. Both consumers share the
// same Pi definitions, provider selection, scope checks and SDK dispatch.
export function crawlTools(config: ProviderConfig, options: { interaction: boolean }) {
  if (config.webProvider !== "melon-data" || !config.crawlUrl) return [];
  const definitions = [crawlToolDefinition, crawlReadToolDefinition, ...(options.interaction ? [crawlInteractToolDefinition] : [])];
  return definitions.map(tool => ({
    ...dataToolMetadata(tool, crawlParameters(tool)),
    async execute(input: Record<string, unknown>, scope: string, signal?: AbortSignal) {
      if (!scope) throw Error("A crawl session is required.");
      if (tool === crawlReadToolDefinition) return readPage(config, scope, input, signal);
      return fetchPages(config, scope, input, signal, tool === crawlInteractToolDefinition);
    },
  }));
}

export function crawlResearch(config: ProviderConfig): ResearchTool[] {
  return crawlTools(config, { interaction: true }).map(({ execute, ...tool }) => ({
    ...tool,
    group: "web",
    async run(input, signal, _evidence, scope) {
      if (!scope) throw Error("A research session is required.");
      const cwd = sessionDirectory(config.crawlRoot, scope);
      // Relative references survive tool re-resolution. Only this Eve session can resolve them.
      const display = (text: string) => text.replaceAll(cwd + sep, "").replaceAll(cwd, ".");
      const defaults = tool.name === crawlReadToolDefinition.name ? { mode: "chunks" } : { returnMode: "inline" };
      let result;
      try {
        result = await execute({ ...defaults, ...input }, scope, signal);
      } catch (error) {
        // Preserve the SDK's input guidance before Eve maps provider errors to "Source unavailable".
        if (error instanceof CrawlValidationError) return { rows: [], note: error.message };
        throw error;
      }
      if ("text" in result) {
        const { text, details } = result;
        const manifest = details.evidence.manifestMetadata;
        if (manifest) {
          return {
            rows: manifest.pages.map(page => ({
              url: page.url,
              title: "Saved views · " + page.url,
              excerpt: display(JSON.stringify(page.views)),
            })),
            next: manifest.nextCall ? display(JSON.stringify(manifest.nextCall)) : undefined,
          };
        }
        const page = details.pageEvidence as { url?: string } | undefined;
        const url = page?.url ?? details.url;
        if (details.error || typeof url !== "string")
          return { rows: [], note: "Choose an exact saved page or URL from this session." };
        const next = details.evidence.nextCall;
        return {
          rows: [{ url, title: "Saved page · " + url, excerpt: display(text) }],
          next: next ? display(JSON.stringify(next)) : undefined,
        };
      }
      const { results, savedFiles } = result.details;
      const text = display(result.content.map(part => part.text).join("\n"));
      const rows = results.filter(page => page.success).map(page => {
        const file = savedFiles.find(f => f.url === page.url);
        const path = file && relative(cwd, file.path);
        const preview = results.length === 1 ? text : path
          ? "Open the saved page with crawl_read for evidence."
          : "See the combined crawl output for this URL.";
        return {
          url: page.url,
          title: page.title || page.url,
          excerpt: path ? "Saved page: " + path + "\n" + preview : preview,
        };
      });
      const saved = rows.length === results.length &&
        rows.every(row => row.excerpt.startsWith("Saved page: "));
      return {
        rows,
        content: results.length > 1 ? (saved && input.returnMode === undefined ? text.slice(0, 1200) : text) : undefined,
        note: rows.length < results.length ? "Some pages could not be loaded." : undefined,
      };
    },
  }));
}
