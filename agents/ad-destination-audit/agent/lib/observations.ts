import { randomUUID } from "node:crypto";
import { canPersistUrl, type AgentTool, type Json, type RunContext } from "@melon/agent-contract";
import { observedFinalUrl, withWebTools, type NativeWebTool } from "@melon/tool-providers/web";
import type { z } from "zod";
import { observation } from "../../contracts/assessment";
import { withExamplePages } from "../../examples/pages";
import { evidenceJson, modelEvidence } from "./evidence";

async function capture(tool: NativeWebTool, url: string, context: RunContext) {
  const started = Date.now();
  let reused = true;
  const fetch = async () => {
    reused = false;
    return evidenceJson(await tool.execute({ url }));
  };
  const result = context.inspectPage
    ? await context.inspectPage(JSON.stringify({ url }), fetch)
    : await fetch();
  return { result, reused, durationMs: Date.now() - started, observedAt: new Date(started).toISOString() };
}

export async function inspectDestination(input: Json, context: RunContext): Promise<Json> {
  if (!input || typeof input !== "object" || !("url" in input) || typeof input.url !== "string") return null;
  const url = input.url;
  if (!canPersistUrl(url)) return null;
  return withWebTools(randomUUID(), async (tools) => {
    const inspect = withExamplePages(url, tools).find((t) => t.name === "inspect_page");
    if (!inspect) return null;
    const page = await capture(inspect, url, context);
    const details =
      page.result && typeof page.result === "object" && !Array.isArray(page.result) ? page.result : {};
    await context.report("observation-1", inspect.name, {
      observationId: "observation-1",
      observedAt: page.observedAt,
      input: { url },
      reused: page.reused,
      durationMs: page.durationMs,
      resultPreview: modelEvidence(inspect.name, page.result),
      ...(!!details.error && { status: "failed", error: details.error }),
    });
    return page;
  });
}

export function recordEvidence(url: string, context: RunContext, prefix = "") {
  const observations: z.infer<typeof observation>[] = [];
  let sequence = 0;
  let refreshed = false;
  const seenPages = new Map<string, string>();

  function tracked(native: NativeWebTool, mode: "web" | "ad" | "recheck" = "web"): AgentTool {
    const ad = mode === "ad";
    const reuse = mode !== "recheck";
    async function execute(input: Record<string, unknown>) {
      const id = prefix + "observation-" + ++sequence;
      const initial = id === prefix + "observation-1" && !!context.inspection;
      let observedAt = new Date().toISOString();
      let reused: boolean | undefined;
      const started = Date.now();
      if (ad) refreshed = true;
      let result: unknown;
      let finalUrl: string | null = null;
      let screenshotUrl: string | undefined;
      try {
        if (
          reuse &&
          native.name === "inspect_page" &&
          !input.screenshot &&
          context.inspectPage &&
          typeof input.url === "string"
        ) {
          const page = initial
            ? (context.inspection as Awaited<ReturnType<typeof capture>>)
            : await capture(native, input.url, context);
          result = page.result;
          observedAt = page.observedAt;
          reused = page.reused;
        } else result = await native.execute(input);
        if (!ad) finalUrl = observedFinalUrl(native.name, input, result, url);
        if (
          native.name === "inspect_page" &&
          result &&
          typeof result === "object" &&
          "screenshot" in result
        ) {
          const { screenshot, ...details } = result;
          result = details;
          if (typeof screenshot === "string" && context.saveScreenshot) {
            try {
              screenshotUrl = await context.saveScreenshot(id, screenshot);
            } catch {
              result = { ...details, screenshotError: "Screenshot storage unavailable." };
            }
          }
        }
      } catch (error) {
        result = { error: error instanceof Error ? error.message : "Tool unavailable" };
      }
      const entry = observation.parse(
        evidenceJson({
          id,
          tool: native.name,
          input,
          observedAt,
          result,
          ...(finalUrl && canPersistUrl(finalUrl) ? { requestedUrl: url, finalUrl } : {}),
          ...(screenshotUrl && { screenshotUrl }),
        }),
      );
      observations.push(entry);
      const details =
        entry.result && typeof entry.result === "object" && !Array.isArray(entry.result) ? entry.result : {};
      if (native.name === "shopify_product" && typeof details.reused === "boolean") reused = details.reused;
      const duplicate = reused && typeof input.url === "string" && seenPages.get(input.url);
      if (reused !== undefined && typeof input.url === "string" && !duplicate) seenPages.set(input.url, id);
      const preview = duplicate
        ? { samePageAs: duplicate, note: "Reused evidence. No independent confirmation." }
        : modelEvidence(native.name, entry.result);
      if (!initial)
        await context.report(id, native.name, {
          observationId: id,
          observedAt,
          input: entry.input,
          ...(reused !== undefined && { reused }),
          durationMs: Date.now() - started,
          ...(!!details.error && { status: "failed", error: details.error }),
          ...((id === prefix + "observation-1" || native.name === "shopify_product" || !reuse) && { resultPreview: preview }),
          ...(entry.screenshotUrl && { screenshotUrl: entry.screenshotUrl }),
        });
      return {
        observationId: id,
        result: preview,
        ...(entry.screenshotUrl && { screenshotUrl: entry.screenshotUrl }),
      };
    }
    if (mode !== "web" || !["crawl", "crawl_read", "firecrawl_scrape"].includes(native.name))
      return { ...native, execute };

    // Coalesce identical reads, including concurrent calls. Never reuse failed requests.
    const requests = new Map<string, ReturnType<typeof execute>>();
    return {
      ...native,
      async execute(input) {
        if (input.screenshot) return execute(input);
        const key = JSON.stringify(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)));
        const previous = requests.get(key);
        if (previous) {
          const prior = await previous;
          return {
            result: { samePageAs: prior.observationId, note: "Already recorded. Use that evidence." },
          };
        }
        const pending = execute(input);
        requests.set(key, pending);
        try {
          const value = await pending;
          const result = value.result;
          if (
            result &&
            typeof result === "object" &&
            ("error" in result ||
              ("isError" in result && result.isError) ||
              ("status" in result && result.status === "error"))
          )
            requests.delete(key);
          return value;
        } catch (error) {
          requests.delete(key);
          throw error;
        }
      },
    };
  }
  return { observations, tracked, usedAdLibrary: () => refreshed };
}
