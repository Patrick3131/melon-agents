import type { NativeWebTool } from "@melon/tool-providers/web";
import { canPersistUrl, redact, type Json } from "@melon/agent-contract";

export function auditWebTools(tools: NativeWebTool[]) {
  return tools.filter(tool => !["web_answer", "web_search_searxng", "firecrawl_search"].includes(tool.name));
}

function cleanText(text: string) {
  // A signed URL can also occur inside an ad's copy or a provider's Markdown.
  return text.replace(/https?:\/\/[^\s<>"'\u0060]+/gi, (url) =>
    canPersistUrl(url) ? url : "[private URL omitted]");
}

export function evidenceJson(value: unknown): Json {
  const serialized = JSON.stringify(value, (_key, v) => typeof v === "string" ? cleanText(v) : v);
  return serialized === undefined ? null : redact(JSON.parse(serialized) as Json);
}

// Keep creative copy, card order, landing URLs and pagination in model context.
export function modelEvidence(name: string, value: Json): Json {
  if (name !== "ad_library") {
    return JSON.parse(JSON.stringify(value, (key, field) =>
      typeof field === "string" && /^(text|html|markdown|content|body)$/.test(key) && field.length > 6000
        ? field.slice(0, 4500) + "\n[excerpt shortened]\n" + field.slice(-1500) : field));
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const response = value.response;
  if (!response || typeof response !== "object" || Array.isArray(response) ||
      response.provider !== "meta_ad_library" || !Array.isArray(response.ads)) return value;
  const ads = response.ads.map((ad) => {
    if (!ad || typeof ad !== "object" || Array.isArray(ad)) return ad;
    const creative = { ...ad };
    delete creative.images;
    delete creative.videos;
    if (Array.isArray(creative.cards)) creative.cards = creative.cards.map(card =>
      card && typeof card === "object" && !Array.isArray(card)
        ? Object.fromEntries(Object.entries(card).filter(([key]) => !/(?:image|video).*_url$/.test(key)))
        : card);
    return creative;
  });
  return { ...value, response: { ...response, ads } };
}
