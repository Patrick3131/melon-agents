import { scheduleCapability } from "@melon/agent-runtime/schedule-tool";
import { z } from "zod";

export const briefDocument = { file: "brief.md", maxLength: 4000 };
export const network = z.enum(["meta", "linkedin"]);
const selector = z.string().trim().min(1).max(120);
type Platform = z.infer<typeof network>;
export type Watch =
  | { platform: Platform; kind: "page"; value: string; name: string; source: string }
  | { platform: Platform; kind: "keyword"; value: string };
export const key = (w: Watch) => [w.platform, w.kind, w.value].join(":");
const revision = z.number().int().nonnegative();
const addition = z
  .object({
    platform: network,
    company: selector.optional().describe("Meta domain or LinkedIn company URL"),
    keyword: selector.optional().describe("Discovery phrase instead of a company"),
  })
  .strict()
  .refine((w) => !!w.company !== !!w.keyword, "Choose either company or keyword");

const manage = z
  .object({
    action: z.enum(["edit", "undo", "check", "retry"]),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/)
      .optional()
      .describe("Market for edit, defaults to existing market or US"),
    add: z.array(addition).min(1).max(16).optional(),
    remove: z.array(selector.max(160)).min(1).max(16).optional().describe("Existing watch keys to remove"),
    watch: selector.max(160).optional().describe("Failed watch key for retry"),
    revision: revision.optional().describe("Current settings revision for removals or undo"),
  })
  .strict()
  .superRefine((request, ctx) => {
    const { action, add, remove, watch, country, revision } = request;
    function invalid(message: string) {
      ctx.addIssue({ code: "custom", message });
    }
    if (action === "edit" && !add && !remove) invalid("Supply add or remove");
    if (action !== "edit" && (add || remove || country))
      invalid("Only edit accepts changes to the list or market");
    if ((remove || action === "undo") && revision === undefined)
      invalid("Read results for the current revision");
    if ((action === "retry") !== !!watch) invalid("Supply a watch key only for retry");
  });
export type Manage = z.infer<typeof manage>;
const exploration = z
  .object({
    platform: network,
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/),
    keyword: selector.optional(),
    company: selector.optional().describe("Meta domain or LinkedIn company URL"),
    pageId: z
      .string()
      .regex(/^\d{1,32}$/)
      .optional(),
    includeDates: z
      .boolean()
      .optional()
      .describe("LinkedIn only. Fetch extra ad details for delivery dates when available."),
    cursor: z.string().min(1).max(65536).optional(),
  })
  .strict()
  .refine((v) => !v.includeDates || v.platform === "linkedin", "Dates require LinkedIn")
  .refine(
    (v) => [v.company, v.keyword, v.pageId].filter(Boolean).length === 1 && !(v.company && v.cursor),
    "Choose a keyword, company or pageId. Continue a company search with its returned pageId.",
  );
export type Exploration = z.infer<typeof exploration>;
export const capabilities = {
  ad_library: {
    description:
      "Explore one fresh public ad page without subscribing. Give a country code and one company, keyword or pageId. Follow next only if useful. Keyword matches can be indirect. Calls are paced, finish one before starting another.",
    inputSchema: exploration,
  },
  focus: {
    description:
      "Read shared ICP and preferences. Save the complete body with its current revision only for a lasting team preference. Preserve stated facts, omit inferred personas.",
    inputSchema: z
      .object({
        body: z.string().max(briefDocument.maxLength).optional(),
        revision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable()
          .optional(),
      })
      .strict(),
  },
  manage: {
    description:
      'Edit only the requested watches. Batch all additions in one edit, e.g. add [{platform:"meta",company:"example.com"},{platform:"linkedin",keyword:"hiring"}]. The host verifies companies and preserves other watches. Check runs the saved list once. Retry only checks failedWatches keys. Unresolved companies were never added. Neither schedules anything.',
    inputSchema: manage,
  },
  results: {
    description:
      "Read saved evidence without fresh calls. Defaults to latest changes. Use history for run IDs, ads for verified copy, candidates for keyword leads. Filter by adId or any literal term. Export one or two runs as private JSONL for analysis.",
    inputSchema: z
      .object({
        run: z.string().min(1).max(90).optional(),
        compareRun: z.string().min(1).max(90).optional(),
        section: z.enum(["changes", "ads", "candidates", "history", "export"]).optional(),
        offset: revision.optional(),
        terms: z.array(selector).min(1).max(10).optional(),
        adId: selector.optional(),
      })
      .strict()
      .refine(
        (v) =>
          v.section === "export"
            ? (!v.compareRun || v.run !== v.compareRun) && !v.adId && !v.terms && !v.offset
            : !v.compareRun,
        "Export takes up to two distinct run IDs without filters. compareRun is only for export.",
      ),
  },
  schedule: {
    ...scheduleCapability({ check: "Daily watch check" }),
    description:
      'Only for requests about recurring timing. A one-off check needs no schedule call. To inspect, use {"action":"list","target":"check"}. List before editing. The single schedule is named recurring. Use target check and a daily cron expression with an IANA timezone for create or update.',
  },
};
export type Results = z.infer<typeof capabilities.results.inputSchema>;

export const analystFocus = {
  description: "Read the team's saved company, buyer profile and priorities.",
  inputSchema: z.object({}).strict(),
};
