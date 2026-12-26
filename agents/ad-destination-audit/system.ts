import { layout } from "./agent/lib/workspace";
import type { AgentBehavior } from "@melon/agent-contract";

const reviewers = ["lead", "delegate"];

export const behaviors: AgentBehavior[] = [
  {
    id: "launch", kind: "integration", name: "Standalone MCP launch",
    trigger: "When a client starts an audit through Eve",
    description: "The channel calls run_audit with domains and an optional country. Reviewers cannot call this entry point. Whole-audit retries are disabled to avoid repeating paid requests.",
    source: "standalone/tools/run_audit.ts", related: ["inventory"],
  },
  {
    id: "workspace", kind: "storage", name: "Audit workspace",
    trigger: "During an active review",
    description: "The lead and investigator can use run documents for notes. Findings and evidence stay in the audit report.",
    source: "agent/lib/workspace.ts", instructions: layout, roleIds: reviewers, related: ["assignment", "report"],
  },
  {
    id: "inventory", kind: "script", name: "Build the destination inventory",
    trigger: "When the lead discovers active Meta ads",
    description: "Groups cards by exact click URL within each advertiser. Each target keeps its references so one page review can cover several offers. Discovery coverage stays separate.",
    source: "agent/lib/discover-destinations.ts", roleIds: ["lead"], tools: ["discover_ads"], related: ["identity", "assignment", "inspect"],
  },
  {
    id: "identity", kind: "check", name: "Ambiguous advertiser match",
    trigger: "When the provider returns advertiser candidates",
    description: "Requires a unique normalized brand match with the requested landing domain. The model must also select that same page before the match is used.",
    source: "agent/lib/resolve-advertiser.ts", roleIds: ["lead"], tools: ["discover_ads"],
  },
  {
    id: "assignment", kind: "handoff", name: "Investigator assignment",
    trigger: "If the lead delegates a question",
    description: "Gives a child session only its objective and selected targets. Both roles can save findings. Completion waits for the outstanding targets in that role's assignment.",
    source: "agent/lib/coordinate.ts", roleIds: reviewers, tools: ["delegate", "submit_assessment"], related: ["submit"],
  },
  {
    id: "inspect", kind: "hook", name: "Page observations",
    trigger: "When a reviewer inspects a destination or makes a follow-up call",
    description: "Records inputs, results and observation IDs for the target. An inspection can reuse a saved page. An explicit recheck bypasses reuse.",
    source: "agent/lib/observations.ts", roleIds: reviewers, tools: ["inspect_pages", "get_evidence"], related: ["missing", "product", "submit"],
  },
  {
    id: "missing", kind: "check", name: "Automatic missing-page decision",
    trigger: "When the exact destination appears missing or unavailable",
    description: "Rechecks without cache. Two matching fresh 404 or 410 responses with a missing-page title confirm a broken link. A remaining access barrier leaves it unverified.",
    source: "agent/lib/audit-destination.ts", roleIds: reviewers, related: ["report"],
  },
  {
    id: "product", kind: "integration", name: "Shopify product lookup",
    trigger: "When a landing page identifies a Shopify product",
    description: "Looks up public storefront facts including the advertised variant, availability and price. Caches product facts for reuse within the run.",
    source: "agent/lib/shopify.ts", roleIds: reviewers,
  },
  {
    id: "submit", kind: "check", name: "Finding and offer checks",
    trigger: "When a reviewer submits an assessment for an inspected page",
    description: "Checks cited observation IDs and one comparison per ad reference. Missing navigation evidence or blocked access can leave a verdict unverified. Only the automatic check can confirm a missing page.",
    source: "agent/lib/audit-destination.ts", roleIds: reviewers, tools: ["submit_findings"], related: ["report", "missing"],
  },
  {
    id: "report", kind: "script", name: "Compile advertiser results",
    trigger: "After the destination reviews finish",
    description: "Combines discovery coverage and findings by advertiser. Duplicate destination or inventory results stop report assembly.",
    source: "agent/lib/results.ts", roleIds: ["lead"],
  },
];
