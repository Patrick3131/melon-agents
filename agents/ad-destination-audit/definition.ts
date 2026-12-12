import { selectedModelId } from "@melon/agent-runtime";
import { z } from "zod";
import { auditProviderTools } from "./agent/lib/tool-catalog";
import { pageAssessment } from "./contracts/assessment";
import { defineAgent } from "@melon/agent-contract";
import { input, normalizeDomain } from "./contracts/input";
import { discoveryCoverage } from "./contracts/discovery";
import { finishAudit } from "./agent/lib/results";
import { auditResult } from "./contracts/audit-result";
import { inspectDestination } from "./agent/lib/observations";
import { auditItem } from "./agent/lib/audit-destination";
import { expandDomain } from "./agent/lib/discover-destinations";
import example from "./examples/input.json";

export default defineAgent({
  selectedModel: selectedModelId,
  meta: {
    id: "ad-destination-audit",
    name: "Ad destination audit",
    version: "2.1.0",
    concurrency: 3,
    phases: { prepare: "Find active ads", run: "Check destinations", finish: "Compile report" },
    description: "Compare active ads and their offers with the landing pages a shopper sees.",
    instructions:
      "Enter one or more advertiser domains to find active US Meta ads. Review the agent's findings, source observations and discovery coverage.",
    steps: [
      "Find active ads",
      "Inspect landing pages in parallel",
      "Assess each advertised offer",
      "Group findings by advertiser",
    ],
    capabilities: [
      {
        name: "run_audit",
        description: "Audit active ads for one or more advertiser domains.",
        schema: z.toJSONSchema(input),
      },
      {
        name: "submit_assessment (destination)",
        description: "Submit the evidence and offer comparison for one destination.",
        schema: z.toJSONSchema(pageAssessment),
      },
    ],
  },
  providerTools: auditProviderTools,
  input,
  output: auditResult,
  example,
  prepare(input) {
    return [...new Set(input.domains.map(normalizeDomain))].map((domain) => ({
      label: domain,
      input: { domain },
      expand: true,
    }));
  },
  expand: expandDomain,
  inspect: inspectDestination,
  progress(value) {
    // Historical runs can have a retired input shape.
    const domains = new Set(input.safeParse(value).data?.domains.map(normalizeDomain));
    return {
      unit: "destinations",
      setupLabels: [...domains].map((domain) => "Discovery coverage for " + domain),
      help: "Active ad cards with the same exact URL share a review. Discovery is excluded. Finished reviews include failures and unverified findings.",
    };
  },
  async run(row, context) {
    if (row && typeof row === "object" && "coverage" in row)
      return { coverage: discoveryCoverage.parse(row.coverage) };
    const finding = await auditItem(row, context);
    await context?.report("verdict", "Verdict · " + finding.status, {
      evidence: finding.evidence,
      status: finding.status,
    });
    return finding;
  },
  failedItem: (input) => ({ failedReview: input }),
  summarize(value) {
    const report = auditResult.parse(value);
    return {
      ...report,
      advertisers: report.advertisers.map((group, groupIndex) => ({
        ...group,
        findings: group.findings.map((row, index) => {
          const primary = row.observations?.find((o) => o.id === row.primaryObservationId);
          const result = primary?.result;
          const statusCode =
            result && typeof result === "object" && "statusCode" in result ? result.statusCode : null;
          return {
            advertiser: row.advertiser,
            url: row.url,
            ad: row.ad,
            status: row.status,
            issue: row.issue ?? null,
            accessibility: row.accessibility ?? null,
            evidence: row.evidence.slice(0, 360),
            statusCode,
            detailPath: ["advertisers", groupIndex, "findings", index],
            references: (row.references ?? []).map((ref) => ({ adId: ref.adId, ad: ref.ad })),
            offerComparisons: (row.offerComparisons ?? []).map((c) => ({
              referenceIndex: c.referenceIndex,
              status: c.status,
              observedOffer: c.observedOffer?.slice(0, 240) ?? null,
            })),
          };
        }),
      })),
    };
  },
  finish: finishAudit,
});
