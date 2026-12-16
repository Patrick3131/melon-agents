import { scheduleCapability } from "@melon/agent-runtime/schedule-tool";
import { z } from "zod";
import { linkedinUrl } from "@melon/tool-providers/linkedin";

const request = z
  .object({
    action: z.enum(["set", "refresh", "preview", "purge"]),
    profiles: z.array(z.string()).max(10).optional(),
    post: z.string().optional(),
    includeFlagged: z.boolean().optional(),
  })
  .refine((input) => {
    if (input.action === "preview")
      return !!(linkedinUrl(input.post, "post") || linkedinUrl(input.post, "watch"));
    if (input.action === "set") return !!input.profiles?.every((p) => linkedinUrl(p, "watch"));
    return true;
  }, "Supply a LinkedIn URL for preview or valid profiles for monitoring.");

export const analystDescription =
  "Identify what a post actually discusses, how closely it matches the focus and which engagement would be informative. Compare related posts when helpful.";

export const audience = {
  focus: {
    description:
      "Save the shared complete monitoring-focus.md. Read people first for focus and focusRevision. Keep unrelated preferences. Empty body clears focus. No collection or scheduling.",
    inputSchema: z.object({
      body: z.string().max(4000),
      revision: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  },
  schedule: scheduleCapability({
    check: "Collect fresh watchlist data. One pending single/delay and one recurring cron can coexist. Names are once and recurring. Pause/resume applies to recurring only.",
    report: "Send a read-only summary from saved data. Supply a display name and task instructions on create.",
  }),
  people: {
    description:
      "Use statusOnly for focus, watchlist, last check and schedule questions without loading participants. Read the monitoring focus, watchlist, schedule and observed participants. Filter by headline, days or number of watched profiles. Use offset to page through 20 people at a time.",
    inputSchema: z.object({
      statusOnly: z.boolean().optional(),
      run: z.string().optional(),
      headline: z.string().optional(),
      minProfiles: z.int().min(1).max(10).optional(),
      days: z.int().positive().optional(),
      offset: z.int().nonnegative().optional(),
    }),
  },
  manage: {
    description:
      "Manage the shared watchlist. Set replaces the full list. New profiles are screened first. Use includeFlagged only if the user explicitly wants to track a flagged account anyway. Saving collects an initial baseline without enabling automatic checks. Use the returned monitoring summary. Include all retained profiles. Use [] to clear the watchlist and schedule. Preview takes a post, profile or company URL in post and reads once without saving. Purge permanently erases tracker history, watchlist and focus.",
    inputSchema: request,
  },
};

export const readPost = {
  description: "Read a watched post’s stored text, current focus, revision and any saved interpretation. No external lookup.",
  inputSchema: z.object({ url: z.string().url() }),
};

const interpretation = z.object({
  topic: z.string().trim().min(1).max(160).describe("Specific issue, decision or event"),
  relevance: z.enum(["direct", "adjacent", "unrelated", "unclear"]),
  evidence: z.string().trim().min(1).max(240).describe("Short verbatim phrase from this post"),
  reason: z.string().trim().min(1).max(500).describe("Explain the connection or gap using the post and saved focus only"),
});
export type Interpretation = z.infer<typeof interpretation>;

export const remember = {
  description: "Save a reusable interpretation for this post and focus. A stale revision or unverified excerpt is rejected.",
  inputSchema: readPost.inputSchema.extend({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    analysis: interpretation,
  }),
};
