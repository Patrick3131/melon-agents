import { z } from "zod";
import type { Observation, ResearchTool } from "../../research/types";
import { nativeSchema } from "../../schema";

export const hunterContactInput = z.strictObject({
  domain: z.hostname().max(253).regex(/\.[a-z]{2,}$/i).describe("Official company domain without scheme or path."),
  full_name: z.string().min(2).max(100).regex(/^[\p{L}\p{M} .’'-]+$/u)
    .optional().describe("Public professional name confirmed at this company. Omit to search the domain."),
  departments: z.array(z.string().regex(/^[a-z]{2,30}$/)).min(1).max(20).optional()
    .describe("Optional Hunter domain-search filters such as hr, executive or it. Ignored for a named person."),
});

const person = z.object({
  first_name: z.string().nullish(),
  last_name: z.string().nullish(),
  position: z.string().nullish(),
  linkedin: z.string().nullish(),
  linkedin_url: z.string().nullish(),
  email: z.string().nullish(),
  value: z.string().nullish(),
  provenance: z.string().nullish(),
  verification: z.object({ status: z.string().nullish() }).nullish(),
  sources: z.array(z.object({ uri: z.string() })).nullish(),
});

function observation(raw: unknown, domain: string): Observation[] {
  const parsed = person.safeParse(raw);
  if (!parsed.success) return [];
  const p = parsed.data;
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ");
  const profile = URL.parse(p.linkedin_url || p.linkedin || "");
  const linkedin = profile && /^https:\/\/(?:[a-z]+\.)?linkedin\.com\/in\/[^/]+\/?$/.test(profile.origin + profile.pathname)
    ? profile.origin + profile.pathname : undefined;
  const source = p.sources?.map(s => URL.parse(s.uri)).find(url =>
    url && /^https?:$/.test(url.protocol) && !url.username && !url.password);
  const address = p.email || p.value;
  // Only surface a published, deliverable business address with a citation.
  const email = source && p.provenance === "found" &&
    p.verification?.status === "valid" && z.email().safeParse(address).success &&
    address?.toLowerCase().endsWith("@" + domain) ? address : undefined;
  const url = email ? source?.href : linkedin;
  if (!url) return [];
  return [{
    url,
    title: [name, p.position, domain].filter(Boolean).join(" · "),
    excerpt: [
      email ? "Published work email (Hunter status valid): " + email : "No verified work email.",
      linkedin && "LinkedIn lead: " + linkedin,
      "Check current role and market independently.",
    ].filter(Boolean).join(" "),
  }];
}

export function hunterContact(key: string): ResearchTool {
  return {
    group: "contact",
    name: "contact_enrichment",
    description: "Find published work emails or LinkedIn leads via Hunter. Use a confirmed company domain and optionally a public professional name. Costs credits. Never send private sender or roster details.",
    inputSchema: nativeSchema(z.toJSONSchema(hunterContactInput, { io: "input" })),
    async run(args, signal, _evidence, _scope, reserveCharge) {
      const parsed = hunterContactInput.safeParse(args);
      if (!parsed.success) return { rows: [], note: "Provide a company domain and optionally a public professional name." };
      const domain = parsed.data.domain.toLowerCase();
      const name = parsed.data.full_name?.trim();
      const departments = [...new Set(parsed.data.departments)].sort().join(",");
      const target = name ? name.toLowerCase() : departments ? "department=" + departments : "";
      if (reserveCharge && !await reserveCharge(domain + "/" + target))
        return { rows: [], note: "Lookup already requested. Reuse earlier results." };
      const url = new URL(name ? "email-finder" : "domain-search", "https://api.hunter.io/v2/");
      url.searchParams.set("domain", domain);
      if (name) url.searchParams.set("full_name", name);
      else {
        if (departments) url.searchParams.set("department", departments);
        url.searchParams.set("provenance", "found");
        url.searchParams.set("limit", "5");
      }
      const response = await fetch(url, {
        headers: { "X-API-KEY": key },
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) return { rows: [], note: "Hunter unavailable (" + response.status + "). Check public LinkedIn profiles or the official program." };
      const { data } = await response.json();
      const candidates = name ? [data] : Array.isArray(data?.emails) ? data.emails.slice(0, 5) : [];
      const rows = candidates.flatMap((p: unknown) => observation(p, domain));
      return { rows, provider: "hunter", note: rows.length ? undefined : "No supported Hunter match. Check public LinkedIn profiles or the official program." };
    },
  };
}
