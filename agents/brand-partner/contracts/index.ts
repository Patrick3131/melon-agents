import { z } from "zod";

export const directions = ["Outbound", "Inbound", "Solo", "Roster", "Compare"] as const;
const publicName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{M}\d .&'’()_+@-]+$/u);
const profile = z
  .string()
  .trim()
  .max(250)
  .regex(
    /^https:\/\/(?:www\.)?(?:youtube\.com|youtu\.be|instagram\.com|tiktok\.com)\/[\w./@-]+(?:\?v=[\w-]+)?$/,
  );
export const input = z.strictObject({
  direction: z.enum(directions).describe("Investigation"),
  brand: z
    .string()
    .trim()
    .toLowerCase()
    .max(150)
    .regex(/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,24}$/)
    .meta({ description: "Brand domain", examples: ["peakdesign.com"] }),
  market: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .meta({ description: "Market (country code)", examples: ["US"] }),
  creator: publicName.optional().describe("Creator or roster name"),
  profile: profile.optional().meta({
    description: "YouTube, Instagram or TikTok URL",
    examples: ["https://www.youtube.com/@creator"],
  }),
  brandProfile: profile.optional().describe("Official brand social or YouTube account"),
  competitor: publicName.optional().describe("Competitor to compare"),
  brief: z.string().trim().max(3500).optional().describe("Request or redacted brief"),
});
export type Request = z.infer<typeof input>;
export const example: Request = {
  direction: "Outbound",
  brand: "peakdesign.com",
  market: "US",
  creator: "James Popsys",
  profile: "https://www.youtube.com/@JamesPopsysPhoto",
  brief: "Would a travel photography film make sense? Find a distinctive angle and a public contact route.",
};
export const role = z.enum(["creator", "brand", "contact"]);
export type Role = z.infer<typeof role>;
export const source = z.strictObject({
  id: z.string(),
  title: z.string(),
  url: z.url({ protocol: /^https?$/ }),
  excerpt: z.string(),
  provider: z.string(),
  observed: z.string(),
  published: z.string().nullable(),
});
export type Source = z.infer<typeof source>;
export const packet = z.strictObject({
  role,
  target: z.string(),
  sources: z.array(source),
  gaps: z.array(z.string()),
});
export type Packet = z.infer<typeof packet>;
const line = z.string().trim().min(1).max(650);
export const analysis = z.strictObject({
  findings: z
    .array(
      z.strictObject({
        claim: line,
        evidence: z
          .array(
            z
              .string()
              .regex(/^(creator|brand|contact)-[0-9]+$/)
              .describe("Only the literal ID, e.g. brand-2. No quote, title or notes."),
          )
          .min(1)
          .max(3),
      }),
    )
    .max(5),
  concerns: z.array(line).max(4),
});
export type Analysis = z.infer<typeof analysis>;
export const section = packet.extend(analysis.shape);
export type Section = z.infer<typeof section>;
export function validateResearch(data: Packet, result: Analysis): Section {
  const valid = new Set(data.sources.map((s) => s.id));
  const parsed = analysis.parse(result);
  if (parsed.findings.some((f) => f.evidence.some((id) => !valid.has(id))))
    throw new Error("Unrecognized evidence");
  return { ...data, ...parsed };
}

export const specialistName = (role: Role) => role + "_research";
// The operator provides one message. The coordinator owns all research parameters.
export const launch = z.strictObject({
  question: z
    .string()
    .trim()
    .min(2)
    .max(8000)
    .meta({
      description: "How can I help?",
      examples: [
        "Could James Popsys work with Peak Design? Or paste a brand message. Links, market, timing and what you want to decide all help, but are optional.",
      ],
    }),
});
export const reply = z.strictObject({
  answer: z
    .string()
    .trim()
    .min(1)
    .max(14000)
    .describe("Natural Markdown response. Link evidence directly, never use internal source IDs."),
  draft: z.string().max(4000).optional().describe("Optional editable outreach copy only when useful"),
  concepts: z
    .array(z.strictObject({ title: line, hook: line, deliverable: line }))
    .max(4)
    .optional(),
});
export const memo = reply.extend({ sections: z.array(section) });
export type Launch = z.infer<typeof launch>;
export type Result = z.infer<typeof memo>;

export const discover_identity = {
  description:
    "Find official brand domains and public creator accounts by name. Check candidate YouTube channels against first-party evidence and linked sites before selecting. Never submit brief text, contact details or private terms.",
  inputSchema: z.strictObject({
    name: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[\p{L}\p{M}\d .&'’()_+@-]+$/u),
    kind: z.enum(["brand", "creator"]),
    market: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
  }),
};

const sourceGroup = z.enum(["web", "youtube", "social", "ads", "reddit", "contact"]);
const studyHeader = z.strictObject({ assignment: z.uuid(), groups: z.array(sourceGroup) });
export function studyMessage(header: z.infer<typeof studyHeader>, context: object) {
  return "Research assignment " + JSON.stringify(header) + "\n" + JSON.stringify(context);
}
export function readStudy(message: string) {
  const lines = message.split("\n");
  const line = lines.find((s) => s.startsWith("Research assignment "));
  if (!line) return;
  try {
    const header = studyHeader.parse(JSON.parse(line.slice("Research assignment ".length)));
    const context = lines[lines.indexOf(line) + 1];
    const previous = context && JSON.parse(context).previous;
    return { ...header, ...(previous ? { previous: z.array(source).parse(previous) } : {}) };
  } catch {
    return;
  }
}

const assignment = input.omit({ brief: true }).extend({
  brand: input.shape.brand.optional().describe("Official domain. Omit for a standalone portfolio review."),
  market: input.shape.market
    .default("US")
    .describe("Sampling region only. Do not infer the audience location."),
  roles: z
    .array(role)
    .min(1)
    .max(3)
    .describe(
      "Which specialists will help? Pick any subset. Use contact for a public route or verification.",
    ),
  sources: z
    .array(sourceGroup)
    .optional()
    .describe(
      "Only restrict tools for an explicit source limit. Omit for open-ended research. The contact specialist uses web and contact (business enrichment and email verification). Web alone disables enrichment.",
    ),
  focus: z
    .string()
    .max(500)
    .optional()
    .describe("Question for the specialists. Public context only, no private terms."),
  refresh: z.boolean().optional(),
});

export const research_partnership = {
  description:
    "Call directly to research a public brand domain or creator. Reuse the taskId for follow-ups on the same assignment. Pass public identifiers only. Do not send private terms.",
  inputSchema: assignment,
};
