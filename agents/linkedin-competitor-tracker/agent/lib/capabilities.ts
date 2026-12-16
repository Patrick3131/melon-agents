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
  "Interpret a supplied LinkedIn post against the shared monitoring focus.";

export const audience = {
  focus: {
    description:
      "Save the shared complete monitoring-focus.md. Read people first for focus and focusRevision. Keep unrelated preferences. Empty body clears focus. No collection or scheduling.",
    inputSchema: z.object({
      body: z.string().max(4000),
      revision: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  },
  schedule: {
    description:
      "Manage the shared recurring checks. Set creates or replaces the schedule using five-field cron and an IANA timezone. Pause keeps the timing. Remove clears only the schedule. Read current timing with people.",
    inputSchema: z.object({
      action: z.enum(["set", "pause", "resume", "remove"]),
      cron: z.string().optional(),
      timezone: z.string().optional(),
    }),
  },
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
      "Manage the shared watchlist. Set replaces the full list. New profiles are screened first. Use includeFlagged only if the user explicitly wants to track a flagged account anyway. Scheduling is separate. Include all retained profiles. Use [] to stop tracking the last profile. Preview takes a post, profile or company URL in post and reads once without saving. Purge permanently erases tracker history, watchlist and focus.",
    inputSchema: request,
  },
};

export const remember = {
  description: "Cache an interpretation only on the supplied post revision.",
  inputSchema: z.object({
    url: z.string(),
    revision: z.string(),
    analysis: z.string().max(800),
  }),
};
