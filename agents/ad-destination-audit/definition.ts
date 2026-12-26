import { behaviors } from "./system";
import workflow from "@melon/agent-runtime/workflow";
import { withWorkspace } from "@melon/agent-runtime/workspace";
import { models } from "./config";
import { selectedModelId } from "@melon/agent-runtime";
import { z } from "zod";
import { auditProviderTools } from "./agent/lib/tool-catalog";
import { auditCapabilities, coordinateAudit } from "./agent/lib/coordinate";
import { auditInstructions, childInstructions } from "./agent/lib/prompt";
import { defineAgent, reviewReasons } from "@melon/agent-contract";
import { input, normalizeDomain } from "./contracts/input";
import { discoveryCoverage } from "./contracts/discovery";
import { auditItemKey, finishAudit } from "./agent/lib/results";
import { auditResult } from "./contracts/audit-result";
import { inspectDestination } from "./agent/lib/observations";
import { auditItem } from "./agent/lib/audit-destination";
import { expandDomain } from "./agent/lib/discover-destinations";
import example from "./examples/input.json";

import { assessmentPolicy } from "@melon/agent-runtime";
import { shopifyInstructions, exampleInstructions } from "./agent/lib/prompt";
const scenarioInstructions =
  "Live runs also include these Shopify checks. " + shopifyInstructions + " " + exampleInstructions;
const [lead, investigator] = [
  {
    id: "lead",
    kind: "lead",
    name: "Lead agent",
    activation: "Every audit",
    description:
      "Finds ads and decides which destinations to check together. It can finish alone or call the delegate tool to assign a question and specific destinations.",
    scope: "Can see all destinations and saved evidence. Responsible for the final report.",
    systemInstructions: withWorkspace(auditInstructions) + assessmentPolicy,
    runtimeContext: "The lead receives the requested domains or retry inventory. " + scenarioInstructions,
  },
  {
    id: "delegate",
    kind: "delegate",
    name: "Investigation subagent",
    activation: "Only when delegated",
    description:
      "Eve starts an investigator session for each assignment. It saves findings and returns a summary to the lead.",
    scope:
      "Receives the question, assigned targets and access to their evidence. It cannot see the lead’s conversation, discover ads or delegate further.",
    systemInstructions: withWorkspace(childInstructions) + assessmentPolicy,
    runtimeContext:
      "The investigator receives only the objective and assigned inventory. " + scenarioInstructions,
  },
] as const;
const audit = defineAgent({
  eve: { models, mount: "audit", specialistTools: { workflow }, lead, subagents: { investigator } },
  selectedModel: selectedModelId,
  meta: {
    behaviors,
    id: "ad-destination-audit",
    name: "Ad destination audit",
    version: "3.0.0",
    delegation: true,
    concurrency: 3,
    phases: { prepare: "Find active ads", run: "Check destinations", finish: "Compile report" },
    description: "Compare active ads and their offers with the landing pages a shopper sees.",
    instructions:
      "Enter one or more advertiser domains and an optional two-letter country code to find active Meta ads. The default is US. Review the agent's findings, source observations and discovery coverage.",
    entryPoints: [
      {
        channel: "Dashboard or CLI",
        description: "Submit advertiser domains to start the audit directly.",
      },
      {
        channel: "MCP",
        description:
          "A client such as Claude or Codex sends a request with `agent_start` and checks the result with `agent_get`.",
        internalTool: {
          name: "run_audit",
          description:
            "Eve calls this once it has the domains. It starts the whole audit and returns a report preview. The lead and subagents cannot call it.",
          schema: z.toJSONSchema(input),
        },
      },
    ],
    roles: [lead, investigator],
    capabilities: auditCapabilities,
  },
  coordinate: coordinateAudit,
  providerTools: auditProviderTools,
  input,
  output: auditResult,
  example,
  prepare(request: z.infer<typeof input>) {
    return [...new Set(request.domains.map(normalizeDomain))].map((domain) => ({
      label: domain,
      input: { domain, country: request.country ?? "US" },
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
      setupCount: domains.size,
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
  itemKey: auditItemKey,
  failedItem(input, reason = "review") {
    if (!input || typeof input !== "object" || !("url" in input))
      throw new Error("Cannot record a discovery summary as a failed review.");
    return { failedReview: { ...input, reason: reviewReasons[reason] } };
  },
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
            landingStatus: row.landingStatus ?? null,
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

// Old durable jobs use the individual review path and retain their original
// inventory, progress and report projection. New jobs always use the lead.
audit.previousVersion = (version) =>
  version === "2.1.0"
    ? {
        ...audit,
        coordinate: undefined,
        definition: {
          ...audit.definition,
          version,
          delegation: false,
          roles: undefined,
          behaviors: undefined,
          entryPoints: undefined,
          capabilities: undefined,
        },
      }
    : undefined;
export default audit;
