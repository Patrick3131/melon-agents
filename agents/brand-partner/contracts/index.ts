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
  creator: publicName.optional().describe("Creator name or optional imported list slug for direction Roster"),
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
export const specialistName = (role: Role) => `${role}_research` as const;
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
        "Find brands for a creator or paste a redacted offer. Links, market, timing and what you want to decide all help.",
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
export const memo = reply.extend({ sections: z.array(packet) });
export type Launch = z.infer<typeof launch>;
export type Result = z.infer<typeof memo>;
