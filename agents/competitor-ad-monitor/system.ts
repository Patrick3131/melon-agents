import { layout } from "./agent/lib/workspace";
import type { AgentBehavior } from "@melon/agent-contract";

const analysts = ["coordinator", "ad_analyst"];

export const behaviors: AgentBehavior[] = [
  {
    id: "documents", kind: "storage", name: "Team documents and private exports",
    trigger: "During interactive research",
    description: "The coordinator and ad analyst share team documents. The web researcher works in private scratch space. Exports go to the requesting session's sandbox.",
    source: "agent/lib/workspace.ts", instructions: layout, roleIds: analysts, related: ["store", "export"],
  },
  {
    id: "analyst", kind: "handoff", name: "Ad analyst assignment",
    trigger: "When the coordinator delegates interactive analysis",
    description: "Enables a specialist with access to the brief, saved runs and ad library. Scheduled conversations cannot start this specialist.",
    source: "agent/subagents/ad_analyst/agent.ts", roleIds: analysts, related: ["analyze", "explore"],
  },
  {
    id: "speaker", kind: "hook", name: "Web research task ownership",
    trigger: "At the start of a web research turn",
    description: "A different speaker must start a separate research task. The first delivery identifies the task owner.",
    source: "agent/subagents/web_researcher/hooks/speaker.ts", roleIds: ["web_researcher"], related: ["web"],
  },
  {
    id: "explore", kind: "integration", name: "Ad library exploration",
    trigger: "When a researcher searches Meta or LinkedIn",
    description: "Looks up ads by keyword or advertiser without adding a watch. Exploration has a separate request allowance from scheduled checks.",
    source: "agent/lib/explore.ts", roleIds: analysts, tools: ["ad_library"], related: ["requests", "watchlist"],
  },
  {
    id: "web", kind: "handoff", name: "Public web research",
    trigger: "When the coordinator delegates an interactive question",
    description: "The web researcher gets its own scratch space and web tools. Scheduled digests cannot start this specialist.",
    source: "agent/lib/web.ts", roleIds: ["coordinator", "web_researcher"],
  },
  {
    id: "watchlist", kind: "check", name: "Advertiser identity and watch limits",
    trigger: "When the watchlist changes",
    description: "Resolves company names through the provider before saving page IDs. Unresolved companies stay out. A list can hold up to 16 watches in one country, including keywords.",
    source: "agent/lib/check.ts", roleIds: ["coordinator"], tools: ["manage"], related: ["collect"],
  },
  {
    id: "requests", kind: "check", name: "Request pacing",
    trigger: "Before a provider request or retry",
    description: "Reserves the next request across conversations and respects platform cooldowns. Exploration allows 30 requests per 10 minutes. A wait over 65 seconds defers the request.",
    source: "agent/lib/requests.ts", roleIds: analysts, related: ["collect"],
  },
  {
    id: "collect", kind: "script", name: "Watchlist collector",
    trigger: "On a manual or scheduled check",
    description: "Fetches first pages before continuations and saves progress between calls. A run stops at 32 calls. A fresh start or progress older than 15 minutes resets the partial run.",
    source: "agent/lib/check.ts", roleIds: ["coordinator"], tools: ["manage"], related: ["compare", "store"],
  },
  {
    id: "compare", kind: "check", name: "Changes and coverage alerts",
    trigger: "As results arrive and the collector finishes",
    description: "Establishes a baseline per watch. Later page checks flag newly observed ads and edits to known fields. Keyword matches suggest advertisers. New page failures or platform-wide coverage problems can raise alerts.",
    source: "agent/lib/collector.ts", related: ["digest"],
  },
  {
    id: "store", kind: "storage", name: "Shared monitoring history",
    trigger: "Across conversations and scheduled runs",
    description: "Keeps settings, jobs, runs and pending deliveries in the team's SQL store. The shared company brief lives in brief.md. Analysts can use saved results without collecting ads again.",
    source: "host/service.ts", roleIds: analysts, tools: ["focus", "results"], related: ["export"],
  },
  {
    id: "export", kind: "script", name: "Build an analysis dataset",
    trigger: "When someone requests an export from saved results",
    description: "Exports one or two runs as JSON Lines. Within each run it groups ads by platform and ID, retains matching queries and flags missing copy. Exports above 8 MiB fail.",
    source: "agent/lib/dataset.ts", roleIds: analysts, tools: ["results"], related: ["analyze"],
  },
  {
    id: "analyze", kind: "script", name: "Analyze ad copy",
    trigger: "When the coordinator or ad analyst chooses the Analyze skill",
    description: "Reads an exported dataset and returns a JSON summary. It counts literal phrase matches among ads with known copy and compares shared fields across runs.",
    source: "scripts/analyze.sh", skill: "Analyze", roleIds: analysts,
  },
  {
    id: "timing", kind: "check", name: "Daily schedule",
    trigger: "When enabling or changing monitoring",
    description: "Supports one daily time, defaulting to Europe/Berlin. Activation requires a watchlist, the discovery provider and a Slack destination.",
    source: "agent/lib/timing.ts", roleIds: ["coordinator"], tools: ["schedule"], related: ["digest"],
  },
  {
    id: "digest", kind: "automation", name: "Scheduled check and Slack digest",
    trigger: "Every minute the clock looks for due checks and pending deliveries",
    description: "Queues a digest for changes, alerts or new candidates outside the baseline. Quiet checks stay in history. Delivery retries back off and stop after six failed attempts.",
    source: "host/clock.ts", related: ["delivery"],
  },
  {
    id: "delivery", kind: "handoff", name: "Summarize a saved check",
    trigger: "When a digest is ready to send",
    description: "Starts a Slack conversation with the saved run ID and records the scheduled chat. The coordinator summarizes the run using results.",
    source: "host/eve/agent/schedules/adwatch-clock.ts", roleIds: ["coordinator"], tools: ["results"],
  },
];
