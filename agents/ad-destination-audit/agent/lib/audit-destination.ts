import { AssessmentLimitError } from "@melon/agent-runtime";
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
import { assessInstructions } from "./prompt";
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

export async function auditItem(
  raw: unknown,
  context?: RunContext,
  { web = withWebTools, ads = withMetaAdsLookup }: Sources = {},
): Promise<z.infer<typeof finding>> {
  if (!context?.assessWithTools) throw new Error("Configure an AI model to run the ad destination audit.");
  const assess = context.assessWithTools;
  const discovered =
    raw && typeof raw === "object" && "references" in raw ? discoveredDestination.parse(raw) : undefined;
  const row = discovered ?? destination.parse(raw);
  if (!canPersistUrl(row.url))
    throw new Error("Provide a public destination without credentials or signed parameters.");
  const scope = randomUUID();
  const { observations, tracked, usedAdLibrary } = recordEvidence(row.url, context);
  let accessibility: keyof typeof accessReasons | undefined;

  async function investigate(webTools: NativeWebTool[], adTools: NativeWebTool[], unavailable?: string) {
    const web = withExamplePages(row.url, auditWebTools(webTools));
    const inspect = web.find((tool) => tool.name === "inspect_page");
    const landing =
      context?.inspectPage && inspect ? await tracked(inspect).execute({ url: row.url }) : undefined;
    let recheck: Json | undefined;
    const fixedVerdict = async (evidence: string, missing?: number) => {
      const status = missing ? "confirmed broken" : "unverified";
      await context?.report("verification", missing ? "Confirmed missing page" : "Destination unverified", {
        url: row.url,
        evidence,
        status,
        ...(accessibility && { accessibility }),
      });
      return pageAssessment.parse({
        issue: missing ? "missing_page" : null,
        status,
        evidence,
        primaryObservationId: observations[0]?.id ?? null,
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
    if (!web.length) return fixedVerdict("No page tools are configured. Check the web provider.");
    if (inspect && landing) {
      const first = verifyPage(observations[0].result, row.url);
      accessibility = first.barrier;
      if (first.missing || first.barrier === "unavailable") {
        await context?.report("recheck", "Rechecking destination without cache", {
          url: row.url,
          kind: "retry",
        });
        recheck = await tracked(inspect, "recheck").execute({ url: row.url });
        const second = verifyPage(observations[1].result, row.url);
        accessibility = second.barrier;
        if (first.missing && first.missing === second.missing)
          return fixedVerdict(
            "Two fresh checks of the exact destination returned HTTP " +
              first.missing +
              " and a missing-page title.",
            first.missing,
          );
      }
      if (accessibility) return fixedVerdict(accessReasons[accessibility]);
    }
    const answer = await assess({
      instructions: assessInstructions,
      input: evidenceJson({
        ...row,
        ...(discovered && { references: compactReferences(discovered.references) }),
        landing,
        recheck,
        ...(unavailable ? { adLibraryUnavailable: unavailable } : {}),
      }),
      tools: [...web.map((tool) => tracked(tool)), ...adTools.map((tool) => tracked(tool, "ad"))],
      outputSchema: z.toJSONSchema(pageAssessment),
    }).catch((error) => {
      if (!(error instanceof AssessmentLimitError)) throw error;
      return fixedVerdict(error.message + ". No verified verdict was submitted.");
    });
    const assessment = pageAssessment.parse(answer);
    const seen = new Set(observations.map((observation) => observation.id));
    const citations = [
      assessment.primaryObservationId,
      ...assessment.offerComparisons.flatMap((c) => c.observationIds),
    ];
    if (citations.some((id) => id !== null && !seen.has(id)))
      throw new Error("The assessment cited an observation that was not recorded.");
    const referenceCount = discovered?.references.length ?? 1;
    const indexes = new Set(assessment.offerComparisons.map((c) => c.referenceIndex));
    if (
      indexes.size !== referenceCount ||
      assessment.offerComparisons.length !== referenceCount ||
      [...indexes].some((index) => index >= referenceCount)
    )
      throw new Error("The assessment must identify each supplied ad reference exactly once.");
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
  let refresh: Pick<z.infer<typeof finding>, "references" | "adCheckedAt" | "adVerification"> | undefined;
  const assessment = await web(scope, async (webTools) => {
    if (!discovered || discovered.domain === exampleDomain) return investigate(webTools, []);
    let started = false;
    try {
      const { assessment, discovery } = await ads(discovered.domain, async (adTools) => {
        started = true;
        return investigate(webTools, adTools);
      });
      if (usedAdLibrary()) {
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
  const primary = observations.find((o) => o.id === assessment.primaryObservationId);
  const landing = primary?.requestedUrl === row.url ? primary : undefined;
  return finding.parse(
    evidenceJson({
      ...row,
      ...assessment,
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
