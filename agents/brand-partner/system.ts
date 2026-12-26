import { layout } from "./agent/lib/workspace";
import type { AgentBehavior } from "@melon/agent-contract";

const researchers = ["brand", "creator", "contact"];

export const behaviors: AgentBehavior[] = [
  {
    id: "session", kind: "handoff", name: "Continue a partnership case",
    trigger: "When a dashboard run starts or follows an earlier turn",
    description: "Binds the run to an Eve session in SQL. A follow-up reuses the predecessor's session. If the binding is missing the follow-up stops and asks for a new conversation.",
    source: "agent/lib/run.ts", roleIds: ["coordinator"], related: ["memo"],
  },
  {
    id: "workspace", kind: "storage", name: "Shared partnership files",
    trigger: "When the coordinator or a specialist opens team documents",
    description: "Authorized Slack conversations share the team roster, creator profiles, brand research and outreach notes. Dashboard cases can also have run-scoped files.",
    source: "host/workspace.ts", instructions: layout, roleIds: ["coordinator", ...researchers], related: ["roster"],
  },
  {
    id: "roster", kind: "integration", name: "Optional roster import",
    trigger: "When Slack requests roster data",
    description: "Reads only the lists granted to the user in a DM or to the approved channel. Imported lists are separate from the editable team documents.",
    source: "host/roster.ts", roleIds: ["coordinator"], tools: ["roster"], related: ["contact"],
  },
  {
    id: "contact", kind: "check", name: "Contact researcher availability",
    trigger: "When a roster lookup ran in the current turn",
    description: "Withholds the contact researcher if the lookup has no profiles or any profile is on hold.",
    source: "agent/lib/researcher.ts", roleIds: ["coordinator", "contact"], related: ["scope"],
  },
  {
    id: "speaker", kind: "hook", name: "Research task ownership",
    trigger: "At the start of a specialist turn",
    description: "Compares the caller with the first delivery to this task. A different speaker needs a separate research task.",
    source: "agent/subagents/brand_research/hooks/speaker.ts", roleIds: researchers, related: ["scope"],
  },
  {
    id: "scope", kind: "check", name: "Source selection from the assignment",
    trigger: "When Eve resolves a specialist's tools",
    description: "Combines role permissions with assignment wording. Phrases such as “ads only”, “web only” and “web answer only” narrow the tools available for that turn.",
    source: "agent/lib/research.ts", roleIds: researchers, related: ["reserve"],
  },
  {
    id: "reserve", kind: "check", name: "Sample and charge limits",
    trigger: "Before a limited ad sample or a chargeable lookup",
    description: "Reserves the requested single ad sample per specialist turn. Charge reservations use the conversation, tool and lookup key to prevent duplicate charges for 24 hours.",
    source: "agent/lib/discovery.ts", roleIds: researchers, related: ["sources"],
  },
  {
    id: "sources", kind: "script", name: "Prepare source records",
    trigger: "When a specialist receives provider results",
    description: "Filters unusable URLs, redacts excerpts and assigns stable IDs to deduplicate sources. Returns gaps when a provider fails or the result is too large.",
    source: "agent/lib/research.ts", roleIds: researchers, related: ["memo"],
  },
  {
    id: "memo", kind: "script", name: "Assemble the research memo",
    trigger: "When the dashboard case produces its report",
    description: "Reads direct child sessions, merges recorded sources and gaps by assignment and marks unavailable research histories.",
    source: "agent/lib/report.ts", roleIds: ["coordinator"],
  },
];
