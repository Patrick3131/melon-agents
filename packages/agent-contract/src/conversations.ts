import type { SessionMetrics } from "./inspection.ts";

export type ChannelConversation = {
  scheduled?: boolean;
  readOnly?: boolean;
  source: string;
  label: string;
  externalUrl?: string;
};
export type InspectedConversation = ChannelConversation & {
  position?: number;
  control?: { action: "stop" | "resume"; turnId: string };
  workspaceView?: string;
  agentId: string;
  messages: { author: "participant" | "operator" | "agent"; text: string }[];
  metrics: SessionMetrics;
  busy: boolean;
};
