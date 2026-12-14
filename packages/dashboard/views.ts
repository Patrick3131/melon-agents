import type { ComponentType, ReactNode } from "react";
import type { Json } from "@melon/agent-contract";
export interface AgentView {
  load?: () => Promise<AgentView>;
  Results?: ComponentType<{ runId: string; markdown: (text: string) => ReactNode; value: Json; detail: (value: Json, path?: Json) => ReactNode }>;
  describeItem?: (value: Json, index: number, field?: string) => { label: string; detail?: string };
}
