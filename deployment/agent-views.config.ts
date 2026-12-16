import type { AgentView } from "@melon/dashboard/views";

export const agentViews = new Map<string, AgentView>([
  ["linkedin-competitor-tracker", {}],
  ["brand-partner", { load: () => import("@melon/brand-partner/dashboard") }],
  ["ad-destination-audit", { load: () => import("@melon/ad-destination-audit/dashboard") }],
]);
