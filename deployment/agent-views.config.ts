import type { AgentView } from "@melon/dashboard/views";

const audit = () => import("@melon/ad-destination-audit/dashboard");

export const agentViews = new Map<string, AgentView>([
  ["ad-destination-audit", { async load() {
    const { AuditResults, describeAuditItem } = await audit();
    return { Results: AuditResults, describeItem: describeAuditItem };
  } }],
]);
