import type { AgentView } from "@melon/dashboard/views";

// Object keys catch duplicate IDs at compile time. Generic views need no registration.
export const agentViews = new Map<string, AgentView>(Object.entries({
  "brand-partner": { load: () => import("@melon/brand-partner/dashboard") },
  "ad-destination-audit": { load: () => import("@melon/ad-destination-audit/dashboard") },
}));

export const dashboardTitle = "Melon Agents";
