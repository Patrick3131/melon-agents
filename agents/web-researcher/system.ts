import type { AgentBehavior } from "@melon/agent-contract";

export const behaviors: AgentBehavior[] = [
  {
    id: "operator", kind: "check", name: "Standalone research access",
    trigger: "When the dashboard resolves research and file access",
    description: "Enables these tools for the local dashboard operator in a top-level Web Researcher session. Delegated researchers use their host's permissions.",
    source: "agent/lib/access.ts", roleIds: ["coordinator"], related: ["web", "delegated"],
  },
  {
    id: "web", kind: "integration", name: "Public research providers",
    trigger: "When an authorized researcher chooses a web source",
    description: "Connects the available discovery and retrieval providers. The researcher can return to passages from saved pages in the same session. Shared team documents are unavailable here.",
    source: "agent/tools/research.ts", roleIds: ["coordinator"], tools: ["web_answer", "crawl", "crawl_read", "crawl_interact"],
  },
  {
    id: "delegated", kind: "handoff", name: "Embedded web researcher",
    trigger: "When another agent installs this researcher as a specialist",
    description: "The host supplies authorization and an optional model. The child has its own task session, saved pages and instructions for returning findings and open questions to the coordinator.",
    source: "subagent.ts",
  },
];
