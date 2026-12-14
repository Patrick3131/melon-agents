import { createHash } from "node:crypto";
import { canPersistUrl } from "@melon/agent-contract";
import { researchTools, type ResearchTool } from "@melon/tool-providers/research";
import { packet, type Packet, type Request, type Role, type Source } from "../../contracts";

export function publicTarget(role: Role, params: Request) {
  return {
    brand: params.brand,
    market: params.market,
    competitor: params.competitor,
    ...(role === "creator"
      ? { profile: params.profile, creator: params.creator }
      : role === "brand"
        ? { brandProfile: params.brandProfile }
        : {}),
  };
}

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
) {
  const sources: Source[] = [];
  const gaps: string[] = [];
  let next: string | undefined;
  let content: string | undefined;
  try {
    const result = await tool.run(input, signal, evidence, sessionId);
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
      const excerpt = tool.name.startsWith("crawl")
        ? row.excerpt.trim().slice(0, 12000)
        : clean(row.excerpt, tool.name === "youtube_transcript" ? 3500 : 700);
      // Stable even if Eve executes several calls in parallel or replays a step.
      const hash = createHash("sha256")
        .update(JSON.stringify([tool.name, row.url, excerpt]))
        .digest("hex")
        .slice(0, 10);
      const id = role + "-" + parseInt(hash, 16);
      if (sources.some((s) => s.id === id)) continue;
      sources.push({
        id,
        title: clean(row.title, 170),
        url: row.url,
        excerpt,
        provider: result.provider ?? tool.name,
        observed,
        published: row.published ?? null,
      });
      if (sources.length >= 8) break;
    }
    next = result.next;
    content = result.content;
    if (result.note) gaps.push(tool.name + ": " + result.note);
    if (!sources.length && !result.note) gaps.push(tool.name + ": no public results");
    if (result.rows.length > sources.length) gaps.push(tool.name + ": partial sample");
  } catch {
    if (signal.aborted && signal.reason?.name !== "TimeoutError") signal.throwIfAborted();
    gaps.push(tool.name === "crawl_interact"
      ? "Interaction unconfirmed. Do not replay. Check the public page with crawl instead."
      : tool.name + ": unavailable. Try another public source or report the gap.");
  }
  return { sources, gaps, next, content };
}
export function mergePackets(base: Packet, results: Pick<Packet, "sources" | "gaps">[]) {
  const all = [base, ...results];
  return packet.parse({
    ...base,
    sources: [...new Map(all.flatMap((p) => p.sources).map((s) => [s.id, s])).values()],
    gaps: [...new Set(all.flatMap((p) => p.gaps))],
  });
}
