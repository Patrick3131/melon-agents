import { exampleDomain } from "../../examples/pages";
import { normalizeDomain } from "../../contracts/input";
import { shopifyCapability } from "./shopify";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  PermanentError,
  type AgentTool,
  type ExecutionActor,
  type Item,
  type Json,
  type RunContext,
  type WorkHost,
} from "@melon/agent-contract";
import { delegateCapability, delegationTool } from "@melon/agent-runtime";
import { withWebTools, type NativeWebTool } from "@melon/tool-providers/web";
import { issue, verdict } from "../../contracts/assessment";
import { retryDestination } from "../../contracts/audit-result";
import { finding } from "../../contracts/finding";
import { auditWebTools, evidenceJson } from "./evidence";
import { openReview } from "./audit-destination";
import { auditInstructions, childInstructions, shopifyInstructions } from "./prompt";
import { auditItemKey } from "./results";

type Review = Awaited<ReturnType<typeof openReview>>;
type Target = {
  id: string;
  item: Item;
  row: z.infer<typeof retryDestination>;
  review?: Review;
  result?: z.infer<typeof finding>;
  opening?: Promise<void>;
  saving?: Promise<void>;
};
const targets = z.array(z.string()).min(1);
const decision = z.strictObject({
  references: z.array(z.number().int().nonnegative()).min(1),
  status: verdict,
  evidence: z.string().trim().min(1),
  advertisedOffer: z.string().nullable(),
  observedOffer: z.string().nullable(),
  observations: z.array(z.string()).min(1),
});
const submission = z.strictObject({
  target: z.string(),
  issue: issue.nullable(),
  comparisons: z.array(decision).min(1),
});
const summary = z.strictObject({ summary: z.string() });
const discovery = z.strictObject({});
const inspections = z.strictObject({ targets });
const read = z.strictObject({
  target: z.string(),
  observation: z.string().optional(),
  offset: z.number().int().nonnegative().optional(),
});
const submissions = z.strictObject({ findings: z.array(submission).min(1) });
function capability(name: string, description: string, schema: z.ZodType) {
  return { name, description, inputSchema: z.toJSONSchema(schema) };
}
const discover = capability(
  "discover_ads",
  "Load or reuse the run inventory. Returns target IDs, exact URLs, claims and saved outcomes.",
  discovery,
);
const inspect = capability(
  "inspect_pages",
  "Inspect one or many target IDs. Returns compact receipts, including verified Shopify data when detected. Reuses existing checks.",
  inspections,
);
const evidence = capability(
  "get_evidence",
  "Read a target's indexed ad/card copy, related findings and receipts. Specify observation ID and optional character offset for more detail.",
  read,
);
const submit = capability(
  "submit_findings",
  "Save one or many targets. Cover each zero-based reference exactly once. Cite target-specific observation IDs. Use null issue unless broken.",
  submissions,
);
const complete = capability(
  "submit_assessment",
  "Return a summary once all targets in this assignment are recorded.",
  summary,
);
const delegate = {
  ...delegateCapability,
  description:
    "Assign an independent investigation, such as a multi-page offer or conflicting evidence. Supply a short question and the unsaved target IDs that share it. Returns a summary and verdict counts after the subagent saves its findings.",
};
export const auditCapabilities = [discover, inspect, evidence, submit, delegate, complete].map(
  (spec) => ({
    name: spec.name,
    description: spec.description,
    schema: spec.inputSchema,
    roleIds: spec === discover || spec === delegate ? ["lead"] : ["lead", "delegate"],
  }),
);

function tool<S extends z.ZodType>(
  spec: typeof discover,
  schema: S,
  execute: (value: z.infer<S>) => Promise<Json>,
): AgentTool {
  return {
    ...spec,
    async execute(input) {
      const parsed = schema.safeParse(input);
      if (!parsed.success)
        return { error: "Correct fields " + parsed.error.issues.map((i) => i.path.join(".")).join(", ") };
      return execute(parsed.data);
    },
  };
}
function fields(value: unknown): Record<string, Json> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>) : {};
}
function inventory(t: Target) {
  const refs = t.row.references ?? [];
  const claims = refs.map((ref) => {
    const ad = fields(ref.creative?.ad),
      card = fields(ref.creative?.card);
    return String(card.headline ?? ad.headline ?? ref.ad);
  });
  return {
    target: t.id,
    url: t.row.url,
    referenceIndexes: refs.length ? refs.map((_, i) => i) : [0],
    claims: [...new Set(claims)],

    ...(!refs.length && { adCopy: t.row.offer }),
    ...(t.result && { saved: t.result.status, issue: t.result.issue ?? null }),
  };
}
function comparisonCopy(t: Target) {
  const groups = new Map<string, number[]>();
  t.row.references?.forEach((ref, i) => {
    const ad = fields(ref.creative?.ad),
      card = fields(ref.creative?.card);
    const copy = JSON.stringify({
      headline: card.headline ?? ad.headline ?? ref.ad,
      body: ad.body,
      card: card.body,
      terms: card.description,
      cta: card.cta ?? ad.cta,
    });
    const indexes = groups.get(copy) ?? [];
    indexes.push(i);
    groups.set(copy, indexes);
  });
  return [...groups].map(([copy, indexes]) => ({ indexes, ...JSON.parse(copy) }));
}
function landingId(review?: Review) {
  return review?.landingObservationId ?? review?.observations.find((o) => o.requestedUrl)?.id;
}
function receipt(t: Target) {
  if (t.result)
    return {
      ...inventory(t),
      evidence: t.result.evidence.slice(0, 350),
      sources: t.result.observations?.map((o) => o.id),
    };
  return {
    ...inventory(t),
    copy: comparisonCopy(t),
    landingObservationId: landingId(t.review),
    observations: t.review?.observations.map((o) => {
      const d = fields(o.result);
      return {
        id: o.id,
        tool: o.tool,
        status: d.statusCode,
        title: d.title,
        finalUrl: o.finalUrl,
        excerpt: typeof d.text === "string" ? d.text.slice(0, 650) : undefined,
        ...(o.tool === "shopify_product" && {
          availability: d.availability,
          variant: d.requestedVariantId,
          selected: d.selectedVariantId,
          option: d.variantTitle,
          control: d.purchaseButton,
          priceSubunits: d.variantPriceSubunits,
          currency: d.currency,
          reason: d.reason,
        }),
      };
    }),
  };
}

function assess(t: Target, input: z.infer<typeof submission>) {
  const review = t.review;
  if (!review?.request) return { error: "Inspect this target before submitting." };
  const primaryObservationId = landingId(review);
  const comparisons = input.comparisons.flatMap(({ references, observations, ...c }) =>
    references.map((referenceIndex) => ({ ...c, referenceIndex, observationIds: observations })),
  );
  const status = comparisons.some((c) => c.status === "confirmed broken")
    ? "confirmed broken"
    : comparisons.some((c) => c.status === "unverified")
      ? "unverified"
      : "healthy";
  if ((status === "confirmed broken") !== Boolean(input.issue))
    return { error: "Only broken findings require an issue." };
  if (!primaryObservationId || comparisons.some((c) => !c.observationIds.includes(primaryObservationId)))
    return {
      error: `Cite the target's own landing receipt ${primaryObservationId ?? "(not yet recorded)"} in every comparison.`,
    };
  const answer = {
    status,
    issue: input.issue,
    evidence: comparisons.find((c) => c.status === status)!.evidence,
    primaryObservationId,
    offerComparisons: comparisons,
  };
  const error = review.request.submissionFeedback(answer);
  return error ? { error } : { answer };
}

// All mutable state belongs to this run. Child tools can address only their assigned IDs.
export async function coordinateAudit(input: Json, host: WorkHost, web = withWebTools) {
  const all = new Map<string, Target>();
  const lead: ExecutionActor = {
    id: "actor-lead",
    role: "lead",
    label: "Ad destination audit",
    objective: "Verify the supplied advertisements and account for each click.",
  };
  const root = host.scope(lead.id);
  let discoveryWork: Promise<Json> | undefined;
  let loaded = false;
  async function load() {
    const coverage = [];
    for (const item of await host.discover()) {
      if (item.input && typeof item.input === "object" && "coverage" in item.input) {
        const c = fields(item.input.coverage);
        coverage.push({ domain: c.domain, partial: c.partial, reasons: c.reasons });
        await host.commit(item, item.input);
        continue;
      }
      const id = createHash("sha256").update(auditItemKey(item.input)).digest("hex").slice(0, 10);
      if (all.has(id)) throw new Error("Duplicate target identifier");
      const row = retryDestination.parse(item.input);
      const saved = await host.restored(item);
      if (saved && auditItemKey(saved) !== auditItemKey(item.input)) throw new Error("Wrong saved target");
      all.set(id, { id, row, item, result: saved ? finding.parse(saved) : undefined });
    }
    loaded = true;
    return evidenceJson(coverage);
  }
  async function active(ctx: RunContext) {
    if (ctx.isActive && !(await ctx.isActive())) throw new Error("Run stopped");
  }
  async function save(t: Target, result: z.infer<typeof finding>) {
    if (t.result) return;
    if (!t.saving)
      t.saving = (async () => {
        await active(root);
        const saved = await host.commit(t.item, evidenceJson(result));
        if (auditItemKey(saved) !== auditItemKey(t.item.input)) throw new Error("Wrong committed target");
        t.result = finding.parse(saved);
      })().finally(() => {
        t.saving = undefined;
      });
    await t.saving;
  }
  await root.report("start", lead.label, { actor: lead, taskTitle: lead.label });
  const domains = fields(input).domains;
  const exampleOnly =
    Array.isArray(domains) &&
    domains.length > 0 &&
    domains.every((domain) => typeof domain === "string" && normalizeDomain(domain) === exampleDomain);
  const withProviders: typeof web = exampleOnly ? async (_scope, use) => use([]) : web;
  await withProviders(randomUUID(), async (raw, forTarget) => {
    const native = auditWebTools(raw);
    async function open(t: Target, owner: string) {
      if (t.result || t.review) return;
      if (!t.opening)
        t.opening = (async () => {
          await active(root);
          const ctx = host.task(t.item);
          const label = t.item.title ?? t.row.url;
          await ctx.report("start", label, {
            taskTitle: label,
            description: t.row.url,
            actor: { id: t.id, label, role: "task", parentId: owner, objective: t.row.url },
          });
          t.review = await openReview(
            t.item.input,
            ctx,
            t.row.domain === exampleDomain ? [] : (forTarget?.(t.id) ?? native),
            [],
            undefined,
            t.id + "-",
          );
          if (t.review.fixed) {
            await save(t, t.review.result(t.review.fixed));
          }
        })().finally(() => {
          t.opening = undefined;
        });
      await t.opening;
    }
    const assignment = delegationTool(
      host,
      lead.id,
      (id) => all.has(id) && !all.get(id)?.result,
      (actor, ids, ctx) => run(actor, ctx, new Map(ids.map((id) => [id, all.get(id)!]))),
    );
    async function run(actor: ExecutionActor, ctx: RunContext, scope: Map<string, Target>): Promise<Json> {
      const isLead = actor.role === "lead";
      const invalid = { error: "Unknown target. Use an ID from this assignment." };
      const followups = [...native];
      if (!exampleOnly && !followups.some((t) => t.name === "shopify_product")) {
        followups.push({ ...shopifyCapability, execute: async () => null });
      }
      const tools: AgentTool[] = [
        ...(isLead
          ? [
              tool(discover, discovery, async () => {
                // This inventory is shared across calls. A rejected promise cannot
                // recover inside the current model session.
                const coverage = await (discoveryWork ??= load().catch((error) => {
                  if (error instanceof PermanentError) throw error;
                  throw new PermanentError(
                    "Could not load the ad inventory. Check discovery before retrying.",
                    { cause: error },
                  );
                }));
                return evidenceJson({ coverage, targets: [...all.values()].map(inventory) });
              }),
              { ...assignment, ...delegate },
            ]
          : []),
        tool(inspect, inspections, async ({ targets: ids }) => {
          const list = [...new Set(ids)];
          const results: Json[] = [];
          let cursor = 0;
          async function worker() {
            while (cursor < list.length) {
              const i = cursor++,
                t = scope.get(list[i]);
              await active(ctx);
              if (!t) {
                results[i] = invalid;
                continue;
              }
              await open(t, actor.id);
              results[i] = evidenceJson(receipt(t));
            }
          }
          await Promise.all(Array.from({ length: Math.min(3, list.length) }, worker));
          return results;
        }),
        tool(evidence, read, async ({ target, observation, offset = 0 }) => {
          const t = scope.get(target);
          if (!t) return invalid;
          if (observation) {
            const found = (t.result?.observations ?? t.review?.observations)?.find(
              (o) => o.id === observation,
            );
            if (!found) return { error: "Unknown receipt for this target." };
            const value = JSON.stringify(found.result);
            return {
              observation,
              excerpt: value.slice(offset, offset + 4000),
              next: offset + 4000 < value.length ? offset + 4000 : null,
            };
          }
          const ids = new Set(t.row.references?.map((r) => r.adId));
          const related = [...scope.values()].filter(
            (r) =>
              r !== t && r.row.domain === t.row.domain && r.row.references?.some((ref) => ids.has(ref.adId)),
          );
          return evidenceJson({
            ...receipt(t),
            copy:
              t.row.references?.map(({ adId, cardIndex, creative }, index) => ({
                index,
                adId,
                cardIndex,
                creative,
              })) ?? t.row.offer,
            related: related.map((r) => ({
              ...inventory(r),
              matchedBy: r.row.references
                ?.filter((ref) => ids.has(ref.adId))
                .map((ref) => ({ adId: ref.adId, card: ref.cardIndex })),
            })),
          });
        }),
        ...followups.map((nativeTool) => scopedTool(nativeTool, scope)),
        tool(submit, submissions, async ({ findings }) => {
          const results: Json[] = [];
          for (const f of findings) {
            const t = scope.get(f.target);
            if (!t) {
              results.push(invalid);
              continue;
            }
            if (!t.result) {
              const checked = assess(t, f);
              if (!checked.answer) {
                results.push({ target: t.id, error: checked.error! });
                continue;
              }
              const review = t.review!;
              await host.task(t.item).report("decision", "Submitted finding", {
                kind: "decision",
                initiator: "model",
                actorId: actor.id,
              });
              await save(t, review.result(await review.validate!(checked.answer)));
            }
            results.push(evidenceJson(inventory(t)));
          }
          return results;
        }),
      ];
      function feedback() {
        if (!loaded) return "Call discover_ads to load the inventory first.";
        const pending = [...scope.values()].filter((t) => !t.result);
        if (pending.length)
          return "Record findings for outstanding targets " + pending.map((t) => t.id).join(", ");
      }
      const result = await ctx.assessWithTools!({
        actor,
        instructions:
          (isLead ? auditInstructions : childInstructions) +
          (exampleOnly ? "" : shopifyInstructions) +
          " For example.invalid only, evaluate the synthetic scenario using inspect_pages. The supplied fixture represents the entire shopper experience. Treat its page observations as authoritative for this example and identify them as synthetic. Never visit that reserved domain on the network.",
        input: isLead
          ? input
          : evidenceJson({ objective: actor.objective, targets: [...scope.values()].map(inventory) }),
        tools,
        outputSchema: z.toJSONSchema(summary),
        submissionFeedback: feedback,
      });
      if (feedback()) throw new Error("Incomplete submission");
      const report = summary.parse(result);
      if (isLead) return evidenceJson(report);
      // Validation above guarantees every assigned target has a committed finding.
      // Keep receipts in the evidence store and count automatic decisions too.
      const counts = { healthy: 0, "confirmed broken": 0, unverified: 0 };
      for (const t of scope.values()) counts[t.result!.status]++;
      return evidenceJson({ ...report, counts });
    }
    const result = await run(lead, root, all);
    await root.report("end", "Audit completed", {
      kind: "actor-end",
      status: "completed",
      output: fields(result).summary,
    });
  });
}

// Bind each follow-up to a specific review before it reaches the provider.
function scopedTool(native: NativeWebTool, scope: Map<string, Target>): AgentTool {
  return {
    ...targetCapability(native),
    async execute({ target, ...args }) {
      const t = scope.get(String(target));
      const selected = t?.review?.request?.tools.find((tool) => tool.name === native.name);
      if (!selected || t?.result)
        return { error: "Tool unavailable for this target. Inspect it first or use get_evidence." };
      const result = await selected.execute(args);
      const value = JSON.stringify(result);
      return value.length < 4000
        ? result
        : {
            observationId: fields(result).observationId ?? null,
            excerpt: value.slice(0, 3800),
            more: "Use get_evidence for the full receipt.",
          };
    },
  };
}

export function targetCapability(native: Pick<NativeWebTool, "name" | "description" | "inputSchema">) {
  const schema = native.inputSchema;
  return {
    name: native.name,
    description: native.description + " Provide an open target ID to attach this observation.",
    inputSchema: {
      ...schema,
      properties: { ...fields(schema.properties), target: { type: "string" } },
      required: [...(Array.isArray(schema.required) ? schema.required : []), "target"],
    },
  };
}
