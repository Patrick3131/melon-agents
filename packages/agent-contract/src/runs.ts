import type { Json } from "./catalog.ts";

export type Status = "queued" | "running" | "completed" | "failed" | "cancelled";
export interface Run {
  conversationId?: string;
  subject?: string;
  turnId?: string;
  id: string;
  agentId: string;
  agentName: string;
  version: string;
  status: Status;
  createdAt: string;
  updatedAt: string;
  total: number;
  done: number;
  progress?: {
    unit: string;
    help: string;
    total: number;
    completed: number;
    failed: number;
    running: number;
    discovering: boolean;
  };
  result?: Json;
  reportNote?: string;
  canResume?: boolean;
  error?: string;
  input: Json;
  workflowId?: string;
}
export interface Activity {
  id: string;
  title: string;
  time: string;
  parent?: string;
  data?: Json;
}

export function itemEvent(item: Pick<import("./agent.ts").Item, "phase">, status: "running" | "completed" | "failed") {
  return { kind: "item" as const, phase: item.phase ?? "run", status };
}

// Older receipts stored the outcome only in the display title.
export function itemFailed(status: unknown, title: string) {
  return status == null ? title.startsWith("Review failed:") : status === "failed" || status === "error";
}
