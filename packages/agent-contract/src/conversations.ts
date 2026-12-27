import type { SessionMetrics } from "./inspection.ts";

export type ChannelConversation = {
  scheduled?: boolean;
  readOnly?: boolean;
  source: string;
  label: string;
  externalUrl?: string;
};
export type RecordLink = { resource: string; record: string; label: string };
export type InspectedConversation = ChannelConversation & {
  position?: number;
  scheduleDestination?: "Dashboard" | "Slack DM" | "new";
  control?: { action: "stop" | "resume"; turnId: string };
  workspaceView?: string;
  agentId: string;
  messages: {
    turnId?: string;
    author: "participant" | "operator" | "agent";
    text: string;
    recordLink?: RecordLink;
    assignment?: { name: string; question: string; answer?: string; state: string };
    tool?: { name: string; label: string; state: string; summary?: string; serviceId?: string };
  }[];
  metrics: SessionMetrics;
  busy: boolean;
};
