import type { HookContext } from "eve/hooks";
import type { Agent, AgentStatus, ResultTable, Assignment, ChannelConversation, ToolInspection } from "@melon/agent-contract";
import type { AuthFn } from "eve/channels/auth";

export type Query = (statement: string, args?: (string | number)[]) => Promise<Record<string, unknown>[]>;

type Session = Pick<HookContext["session"], "id" | "auth" | "parent">;
type Scope = { run: string; owner?: string } | {
  audience: string; author: string; writable: boolean;
};
export type Access = (session: Session) => Scope | null | Promise<Scope | null>;
export type WorkspaceFiles = {
  initialize(defaults: Record<string, string>): Promise<void>;
  read(path: string): Promise<{body: string; revision: string}>;
  save(input: {path: string; parent: string | null; body: string}): Promise<{body: string; revision: string}>;
};

export type Installation = {
  agent: Agent;
  scheduleTool?: string;
  scheduling?: Agent["definition"]["scheduling"];
  results?: (sql: Query) => Promise<ResultTable[]>;
  status?: (sql: Query) => Promise<AgentStatus>;
  slack?: () => {
    team?: string;
    route: string;
    botToken?: string;
    signingSecret?: string;
    appToken?: string;
    users: string[] | "channel";
    channels?: string[];
    simulator?: string;
    dms?: boolean;
    digest?: boolean;
    threadHistory?: boolean;
  };
  dev?: (port: string) => Promise<void>;
  layout?: string;
  legacyActivityRoots?: Record<string, string>;
  access?: Access;
  conversations?: {
    toolLabels?: Record<string, string>;
    dashboardChat?: boolean;
    dashboardSession?(conversation: string): Promise<string | undefined>;
    identify(session: Session): string | undefined;
    describe(address: string): ChannelConversation | undefined;
    assignment?(name: string, message: string, result: unknown): Assignment | undefined;
    tool?(name: string, input: unknown, output: unknown): Pick<ToolInspection, "summary" | "request" | "result"> | undefined;
    participantText(text: string): string | undefined;
  };
  sharedWorkspace?: {
    id: string; label: string; audience: string;
    document?: {file: string; label: string; hint: string; maxLength: number};
  };
  authenticate?: AuthFn<Request>;
};
