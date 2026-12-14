import type { HookContext } from "eve/hooks";
import type { Agent, Assignment, ChannelConversation, ToolInspection } from "@melon/agent-contract";
import type { AuthFn } from "eve/channels/auth";

export type Query = (statement: string, args?: (string | number)[]) => Promise<Record<string, unknown>[]>;

type Session = Pick<HookContext["session"], "id" | "auth" | "parent">;
type Scope = { run: string; owner?: string } | {
  audience: string; author: string; writable: boolean; runId?: string; sessionId?: string;
};
export type Access = (session: Session) => Scope | null | Promise<Scope | null>;
export type Installation = {
  agent: Agent;
  dev?: (port: string) => Promise<void>;
  layout?: string;
  legacyActivityRoots?: Record<string, string>;
  delegates?: string[];
  access?: Access;
  conversations?: {
    workspaceView?: string;
    dashboardSession?(conversation: string): Promise<string | undefined>;
    identify(session: Session): string | undefined;
    describe(address: string): ChannelConversation | undefined;
    assignment?(name: string, message: string, result: unknown): Assignment | undefined;
    tool?(name: string, input: unknown, output: unknown): Pick<ToolInspection, "summary" | "request" | "result"> | undefined;
    participantText(text: string): string | undefined;
  };
  views?: (mode: string) => { id: string; label: string; audience: string }[];
  activityLabel?: (id: string) => string | undefined;
  authenticate?: AuthFn<Request>;
};
