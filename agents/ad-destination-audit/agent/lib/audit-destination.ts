import { exampleDomain, withExamplePages } from "../../examples/pages";
import { randomUUID } from "node:crypto";
import { canPersistUrl, type Json, type RunContext } from "@melon/agent-contract";
import { AdDiscoveryError, withMetaAdsLookup } from "@melon/tool-providers/ad-library";
import { withWebTools, type NativeWebTool } from "@melon/tool-providers/web";
import { z } from "zod";
import { pageAssessment } from "../../contracts/assessment";
import { discoveredDestination } from "../../contracts/discovery";
import { finding } from "../../contracts/finding";
import { destination } from "../../contracts/input";
import { auditWebTools, evidenceJson } from "./evidence";
import { recordEvidence } from "./observations";
import { shopifyProduct } from "./shopify";
import { assessInstructions, shopifyInstructions } from "./prompt";
import { accessReasons, verifyPage } from "./verification";
import { recheckReferences } from "./results";

type Sources = { web?: typeof withWebTools; ads?: typeof withMetaAdsLookup };

// Only identical copy is shared. Keep each card, index and offer in the assessment.
function compactReferences(references: z.infer<typeof discoveredDestination>["references"]) {
  const copy = new Map<string, number>();
  return references.map((ref, index) => {
    if (!ref.creative) return ref;
    const key = JSON.stringify(ref.creative);
    const previous = copy.get(key);
    if (previous !== undefined) return { ...ref, creative: { sameCreativeAsReferenceIndex: previous } };
    copy.set(key, index);
    return ref;
  });
}

// Keep inspection, automatic decisions and validation identical for individual
// reviews and a lead agent working on several targets in one conversation.
export async function openReview(
  raw: unknown,
  context: RunContext,
  webTools: NativeWebTool[],
  adTools: NativeWebTool[] = [],
  unavailable?: string,
  prefix = "",
) {
  const discovered =
    raw && typeof raw === "object" && "references" in raw ? discoveredDestination.parse(raw) : undefined;
  const row = discovered ?? destination.parse(raw);
  if (!canPersistUrl(row.url))
    throw new Error("Provide a public destination without credentials or signed parameters.");
  const { observations, tracked, usedAdLibrary } = recordEvidence(row.url, context, prefix);
  let accessibility: keyof typeof accessReasons | undefined;

  async function prepare() {
    const web = withExamplePages(row.url, auditWebTools(webTools));
    const inspect = web.find((tool) => tool.name === "inspect_page");
    const landing =
      inspect && (context?.inspectPage || new URL(row.url).pathname.includes("/products/"))
        ? await tracked(inspect).execute({ url: row.url })
        : undefined;
    let landingObservationId = observations[0]?.id;
    let recheck: Json | undefined;
    const fixedVerdict = async (evidence: string, missing?: number) => {
      const status = missing ? "confirmed broken" : "unverified";
      await context?.report("verification", missing ? "Confirmed missing page" : "Destination unverified", {
        kind: "decision",
        initiator: "automatic",
        url: row.url,
        evidence,
        status,
        ...(accessibility && { accessibility }),
      });
      return pageAssessment.parse({
        issue: missing ? "missing_page" : null,
        status,
        evidence,
        primaryObservationId: landingObservationId ?? observations[0]?.id ?? null,
        offerComparisons: (discovered?.references ?? [row]).map((_, referenceIndex) => ({
          referenceIndex,
          advertisedOffer: null,
          observedOffer: null,
          status,
          evidence,
          observationIds: observations.map((o) => o.id),
        })),
      });
    };
    if (!web.length)
      return { fixed: await fixedVerdict("No page tools are configured. Check the web provider.") };
    if (inspect && landing) {
      const first = verifyPage(observations[0].result, row.url);
      accessibility = first.barrier;
      if (first.missing || first.barrier === "unavailable") {
        await context?.report("recheck", "Rechecking destination without cache", {
          url: row.url,
          kind: "retry",
        });
        recheck = await tracked(inspect, "recheck").execute({ url: row.url });
        landingObservationId = observations[1].id;
        const second = verifyPage(observations[1].result, row.url);
        accessibility = second.barrier;
        if (first.missing && first.missing === second.missing)
          return {
            fixed: await fixedVerdict(
              "Two fresh checks of the exact destination returned HTTP " +
                first.missing +
                " and a missing-page title.",
              first.missing,
            ),
          };
      }
      if (accessibility) return { fixed: await fixedVerdict(accessReasons[accessibility]) };
    }
    const product =
      inspect && landing && context
        ? shopifyProduct(row.url, observations.at(-1)!.result, inspect, context)
        : undefined;
    const shopifyTool = product && tracked(product);
    const shopify = await shopifyTool?.execute({});
    function submissionFeedback(value: Json) {
      const parsed = pageAssessment.safeParse(value);
      if (!parsed.success)
        return (
          "Correct the assessment format at " +
          parsed.error.issues.map((issue) => issue.path.join(".") || "assessment").join(", ") +
          "."
        );
      const assessment = parsed.data;
      // Matching fresh checks are finalized above. A single failure or a
      // conflicting recheck cannot be promoted to a missing page by the model.
      if (assessment.issue === "missing_page")
        return "The landing did not return two matching fresh 404/410 responses with a missing-page title. Assess the offer separately or leave it unverified.";
      const seen = new Set(observations.map((observation) => observation.id));
      const citations = [
        assessment.primaryObservationId,
        ...assessment.offerComparisons.flatMap((c) => c.observationIds),
      ];
      if (citations.some((id) => id !== null && !seen.has(id)))
        return (
          "The assessment cited an observation that was not recorded. Use only recorded IDs from this review. Available IDs are " +
          ([...seen].join(", ") || "none") +
          "."
        );
      const referenceCount = discovered?.references.length ?? 1;
      const indexes = new Set(assessment.offerComparisons.map((c) => c.referenceIndex));
      if (
        indexes.size !== referenceCount ||
        assessment.offerComparisons.length !== referenceCount ||
        [...indexes].some((index) => index >= referenceCount)
      )
        return (
          "The assessment must identify each supplied ad reference exactly once. Include indexes 0 through " +
          (referenceCount - 1) +
          "."
        );
    }
    const request = {
      submissionFeedback,
      instructions: assessInstructions + (shopify ? shopifyInstructions : ""),
      input: evidenceJson({
        ...row,
        ...(discovered && { references: compactReferences(discovered.references) }),
        landing,
        recheck,
        shopify,
        ...(unavailable ? { adLibraryUnavailable: unavailable } : {}),
      }),
      tools: [
        ...web.map((tool) => tracked(tool)),
        ...(shopifyTool ? [shopifyTool] : []),
        ...adTools.map((tool) => tracked(tool, "ad")),
      ],
      outputSchema: z.toJSONSchema(pageAssessment),
    };
    return { request, validate, landingObservationId };
    async function validate(answer: Json) {
      const assessment = pageAssessment.parse(answer);
      const feedback = submissionFeedback(answer);
      if (feedback) throw new Error(feedback);
      // Also protect direct callers that supply tools without a pre-inspection.
      const exact = observations.filter(
        (o) =>
          o.tool === "inspect_page" &&
          o.input &&
          typeof o.input === "object" &&
          "url" in o.input &&
          o.input.url === row.url,
      );
      if (exact.length && exact.every((o) => verifyPage(o.result, row.url).barrier)) {
        accessibility = verifyPage(exact[0].result, row.url).barrier;
        if (accessibility) return fixedVerdict(accessReasons[accessibility]);
      }
      const givesVerdict =
        assessment.status !== "unverified" ||
        assessment.offerComparisons.some((c) => c.status !== "unverified");
      if (givesVerdict && !observations.some((o) => o.requestedUrl === row.url))
        return fixedVerdict("No navigation receipt for the advertised destination.");
      return assessment;
    }
  }
  const prepared = await prepare();
  return { ...prepared, observations, usedAdLibrary, result };
  function result(
    assessment: z.infer<typeof pageAssessment>,
    refresh?: Pick<z.infer<typeof finding>, "references" | "adCheckedAt" | "adVerification">,
  ) {
    const primary = observations.find((o) => o.id === assessment.primaryObservationId);
    const landing = primary?.requestedUrl === row.url ? primary : undefined;
    return finding.parse(
      evidenceJson({
        ...row,
        ...assessment,
        landingStatus: accessibility
          ? "unverified"
          : assessment.issue === "missing_page"
            ? "missing"
            : landing &&
                typeof landing.result === "object" &&
                landing.result &&
                "statusCode" in landing.result &&
                Number(landing.result.statusCode) >= 200 &&
                Number(landing.result.statusCode) < 400
              ? "reachable"
              : "unverified",
        accessibility,
        issue: assessment.issue ?? undefined,
        ...refresh,
        observations,
        finalUrl: landing?.finalUrl ?? null,
        checkedAt: new Date().toISOString(),
        attempts: observations.length,
        ...(landing?.screenshotUrl ? { screenshotUrl: landing.screenshotUrl } : {}),
      }),
    );
  }
}

export async function auditItem(
  raw: unknown,
  context?: RunContext,
  { web = withWebTools, ads = withMetaAdsLookup }: Sources = {},
): Promise<z.infer<typeof finding>> {
  if (!context?.assessWithTools) throw new Error("Configure an AI model to run the ad destination audit.");
  const assess = context.assessWithTools;
  const discovered =
    raw && typeof raw === "object" && "references" in raw ? discoveredDestination.parse(raw) : undefined;
  const scope = randomUUID();
  let active: Awaited<ReturnType<typeof openReview>> | undefined;
  async function investigate(webTools: NativeWebTool[], adTools: NativeWebTool[], unavailable?: string) {
    const review = (active = await openReview(raw, context!, webTools, adTools, unavailable));
    return review.request ? review.validate(await assess(review.request)) : review.fixed;
  }
  let refresh: Pick<z.infer<typeof finding>, "references" | "adCheckedAt" | "adVerification"> | undefined;
  const assessment = await web(scope, async (webTools) => {
    if (!discovered || discovered.domain === exampleDomain) return investigate(webTools, []);
    let started = false;
    try {
      const { assessment, discovery } = await ads(discovered.domain, async (adTools) => {
        started = true;
        return investigate(webTools, adTools.map(tool => ({
          ...tool,
          execute: args => tool.execute({ ...args, country: discovered.country ?? "US" }),
        })));
      });
      if (active?.usedAdLibrary()) {
        const references = recheckReferences(discovered.references, discovered.url, discovery);
        refresh = {
          references,
          adCheckedAt: discovery.observedAt,
          adVerification: references.some((ref) => ref.reconfirmed) ? "active" : "unverified",
        };
      }
      return assessment;
    } catch (error) {
      if (started || !(error instanceof AdDiscoveryError)) throw error;
      return investigate(webTools, [], error.message);
    }
  });
  return active!.result(assessment, refresh);
}
