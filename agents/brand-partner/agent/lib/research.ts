import type { DynamicContext } from "eve/tools";
import { calls, type SessionView } from "eve/events";
import { createHash } from "node:crypto";
import { z } from "zod";
import { canPersistUrl, redact } from "@melon/agent-contract";
import { researchTools, type ResearchTool } from "@melon/tool-providers/research";
import { packet, type Packet, type Role, type Source } from "../../contracts";

export const descriptions = {
  creator: "Identify a creator from a name, handle or link. Explore their work, voice, audience signals and past partnerships.",
  brand: "Find advertisers by topic and market or research a brand’s priorities, campaigns and creator partnerships.",
  contact: "Find a public partnership contact, verified business email, LinkedIn profile or official application route.",
};
const available = researchTools();
function rolesFor(group: ResearchTool["group"]): Role[] {
  if (group === "contact") return ["contact"];
  return group === "web" ? ["brand", "creator", "contact"] : ["brand", "creator"];
}
export const toolsFor = (role: Role, groups?: string[]) =>
  available.filter(
    (tool) =>
      rolesFor(tool.group).includes(role) && (!groups?.length || groups.includes(tool.group)),
  );

// Eve resolves tools and instructions separately against the same turn.
export function researchScope(role: Role, turn?: DynamicContext["turn"]) {
  const message = turn?.input.find(part => part.kind === "text")?.text ?? "";
  const singleAd = /\b(?:one|single|1) (?:active )?ad (?:sample|search|lookup)\b/i.test(message);
  const adsOnly = /\b(?:ads[- ]only|only (?:use )?(?:(?:one|single|1|active|meta) )*ads?)\b/i.test(message);
  const answerOnly = /\b(?:web answer only|only (?:use )?web answer)\b/i.test(message);
  const webOnly = /\b(?:web[- ]only|only (?:use )?web (?:sources|search))\b/i.test(message);
  const tools = toolsFor(role, adsOnly ? ["ads"] : webOnly ? ["web"] : undefined)
    .filter(tool => !answerOnly || tool.name === "web_answer");
  return { tools, singleAd };
}

const observation = packet.pick({ sources: true, gaps: true }).strip();

// Only the approved projection enters Eve events, Code Mode and sandbox files.
export const researchOutput = observation.extend({
  next: z.string().optional(),
  content: z.string().optional(),
});
export const transcriptOutput = researchOutput.extend({
  transcript: z.object({
    video_id: z.string(),
    language: z.string(),
    language_kind: z.string(),
    truncated: z.boolean(),
    window_start_ms: z.number().nullish(),
    next_start_ms: z.number().nullish(),
    text: z.string().nullable(),
    segments: z.array(z.object({ start_ms: z.number(), duration_ms: z.number(), text: z.string() })),
  }).optional(),
});

// Only recorded provider outputs can supply citations or contact evidence.
export function recordedResearch(view: SessionView, tools: readonly ResearchTool[]) {
  const providers = new Set(tools.map(tool => tool.name));
  return calls(view, { kind: "tool" }).flatMap(call => {
    if (!providers.has(call.name.split("__").at(-1)!)) return [];
    const result = observation.safeParse(call.output);
    return result.success ? [result.data] : [];
  });
}

export const capabilities = available.map(({ name, description, inputSchema, group }) => ({
  name,
  description,
  schema: inputSchema,
  roleIds: rolesFor(group),
}));

const clean = (text: string, limit: number) => text.replace(/\s+/g, " ").trim().slice(0, limit);
export async function research(
  role: Role,
  tool: ResearchTool,
  input: Record<string, unknown>,
  signal: AbortSignal,
  evidence?: readonly Source[],
  sessionId?: string,
  reserveCharge?: (key: string) => Promise<boolean>,
): Promise<z.infer<typeof transcriptOutput>> {
  const sources: Source[] = [];
  const gaps: string[] = [];
  let next: string | undefined;
  let content: string | undefined;
  let transcript: z.infer<typeof transcriptOutput>["transcript"];
  try {
    const result = await tool.run(input, signal, evidence, sessionId, reserveCharge);
    const observed = new Date().toISOString();
    for (const row of result.rows) {
      const url = URL.parse(row.url);
      if (
        !url ||
        !/^https?:$/.test(url.protocol) ||
        !canPersistUrl(row.url) ||
        /(?:^|\.)localhost$|^[\d.]+$|:/.test(url.hostname)
      )
        continue;
      const excerpt = String(redact(row.excerpt));
      // Stable even if Eve executes several calls in parallel or replays a step.
      const hash = createHash("sha256")
        .update(JSON.stringify([tool.name, row.url, excerpt]))
        .digest("hex")
        .slice(0, 10);
      const id = role + "-" + parseInt(hash, 16);
      if (sources.some((s) => s.id === id)) continue;
      sources.push({
        id,
        title: String(redact(row.title)),
        url: row.url,
        excerpt,
        provider: result.provider ?? tool.name,
        observed,
        published: row.published ?? null,
      });
    }
    next = result.next;
    content = result.content && String(redact(result.content));
    if (result.transcript && sources.length) {
      const t = result.transcript;
      transcript = {
        ...t,
        text: t.text && String(redact(t.text)),
        segments: t.segments.map(s => ({ ...s, text: String(redact(s.text)) })),
      };
    }
    if (result.note) gaps.push(tool.name + ": " + result.note);
    if (!sources.length && !content && !result.note) gaps.push(tool.name + ": no public results");
    if (result.rows.length > sources.length) gaps.push(tool.name + ": partial sample");
  } catch {
    if (signal.aborted && signal.reason?.name !== "TimeoutError") signal.throwIfAborted();
    gaps.push(tool.name === "crawl_interact"
      ? "Interaction unconfirmed. Do not replay. Check the public page with crawl instead."
      : tool.name + ": unavailable. Try another public source or report the gap.");
  }
  const output = { sources, gaps, next, content, ...(transcript && { transcript }) };
  // Eve cannot offload larger results. Avoid its unbounded inline fallback here.
  if (new TextEncoder().encode(JSON.stringify(output)).length > 10 * 1024 * 1024)
    return { sources: [], gaps: [tool.name + ": result too large. Request a smaller page, transcript window or fewer items."] };
  return output;
}
export function mergePackets(base: Packet, results: Pick<Packet, "sources" | "gaps">[]) {
  const all = [base, ...results];
  return packet.parse({
    ...base,
    sources: [...new Map(all.flatMap(p => p.sources).map(s => [s.id, s])).values()]
      .map(s => ({ ...s, title: clean(s.title, 170), excerpt: clean(s.excerpt, 700) })),
    gaps: [...new Set(all.flatMap((p) => p.gaps))],
  });
}
