import type { AgentBehavior } from "@melon/agent-contract";

export const behaviors: AgentBehavior[] = [
  {
    id: "update", kind: "check", name: "Watchlist replacement",
    trigger: "When adding accounts to the shared list",
    description: "If only some additions pass screening, existing profiles stay on the list. Rate limits or more than ten profiles leave the list unchanged. Accepted additions start a baseline check.",
    source: "agent/tools/manage.ts", roleIds: ["coordinator"], tools: ["manage"], related: ["screen", "collect"],
  },
  {
    id: "reset", kind: "script", name: "Clear tracker data",
    trigger: "Only when the coordinator calls the purge action",
    description: "Clears the shared monitoring focus and deletes the installation's tracker records, including watch settings and history. A current refresh lock blocks the purge.",
    source: "agent/lib/monitor.ts", roleIds: ["coordinator"], tools: ["manage"], related: ["history", "focus"],
  },
  {
    id: "speaker", kind: "hook", name: "Specialist task ownership",
    trigger: "At the start of a specialist turn",
    description: "Compares the caller with the first delivery. A different speaker must start a separate research task.",
    source: "agent/subagents/post_analyst/hooks/speaker.ts", roleIds: ["web_researcher", "post_analyst"], related: ["web", "interpret"],
  },
  {
    id: "screen", kind: "check", name: "New profile screening",
    trigger: "Before adding a profile or company to the watchlist",
    description: "Samples up to five posts from the last 90 days. A median above five reactions qualifies, including small samples. An override accepts a profile with posts. The initial check reuses the sample.",
    source: "agent/lib/screen.ts", roleIds: ["coordinator"], tools: ["manage"], related: ["collect"],
  },
  {
    id: "collect", kind: "script", name: "Post and participant collection",
    trigger: "On a watchlist refresh or scheduled check",
    description: "Tracks up to ten accounts. Revisits pending and recent posts, gathers reactions and comments, and records coverage gaps. A one-off preview stays out of repeat activity.",
    source: "agent/lib/monitor.ts", roleIds: ["coordinator"], tools: ["manage"], related: ["history", "notify"],
  },
  {
    id: "history", kind: "storage", name: "Shared engagement history",
    trigger: "When the tracker saves or queries results",
    description: "Keeps watch settings, runs, posts and participant activity in installation-wide SQL records. Links known profiles to returning participants across checks.",
    source: "agent/lib/monitor.ts", roleIds: ["coordinator", "post_analyst"], tools: ["people", "read_post"], related: ["interpret", "report"],
  },
  {
    id: "web", kind: "handoff", name: "Public web research",
    trigger: "When the coordinator delegates an interactive question",
    description: "Enables a web researcher for public context such as a company website. Digest and report sessions cannot start this specialist.",
    source: "agent/lib/web.ts", roleIds: ["coordinator", "web_researcher"], related: ["focus"],
  },
  {
    id: "focus", kind: "storage", name: "Monitoring focus",
    trigger: "When an authorized connection reads or updates priorities",
    description: "Shares monitoring-focus.md across connections. The focus guides highlights while all participants remain available. The file holds up to 4,000 characters.",
    source: "host/focus.ts", roleIds: ["coordinator"], tools: ["focus"], related: ["interpret"],
  },
  {
    id: "interpret", kind: "check", name: "Save a post interpretation",
    trigger: "When the post analyst saves its analysis",
    description: "Checks the revision and the quoted passage against the saved post. Rejects stale revisions and unmatched excerpts. With no saved focus, only “unclear” relevance can be saved.",
    source: "agent/lib/monitor.ts", roleIds: ["post_analyst"], tools: ["read_post", "remember"],
  },
  {
    id: "notify", kind: "automation", name: "Watchlist checks and notifications",
    trigger: "When a one-time or recurring collection is due",
    description: "Reuses a saved run for the same occurrence. Sends a summary for one-time checks, new posts, engagement or alerts. Repeated coverage warnings alone can stay quiet. A missing original thread skips delivery.",
    source: "host/checks.ts", roleIds: ["coordinator"], tools: ["schedule"], related: ["digest"],
  },
  {
    id: "digest", kind: "handoff", name: "Slack summary",
    trigger: "When a completed check needs a notification",
    description: "Passes the saved run ID to a Slack session, asks the coordinator to summarize participants and records the scheduled chat.",
    source: "host/eve/agent/schedules/monitor-clock.ts", roleIds: ["coordinator"], tools: ["people"],
  },
  {
    id: "report", kind: "automation", name: "Read-only Slack reports",
    trigger: "When a separate reporting schedule fires",
    description: "Starts a report conversation over saved participants. Reports never trigger LinkedIn collection and can run independently of the watchlist schedule.",
    source: "host/eve/agent/schedules/reports.ts", roleIds: ["coordinator"], tools: ["people"],
  },
];
