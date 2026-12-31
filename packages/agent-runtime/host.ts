import type { HookContext } from "eve/hooks";
import type { DatabaseTable, Agent, AgentStatus, WorkspaceResource, ResultQuery, ResultTable, Assignment, ChannelConversation, RecordLink, ToolInspection } from "@melon/agent-contract";
import type { AuthFn, AuthResult } from "eve/channels/auth";

export type Query = (statement: string, args?: (string | number)[]) => Promise<Record<string, unknown>[]>;

type Session = Pick<HookContext["session"], "id" | "auth" | "parent">;
type Scope = { run: string; owner?: string } | {
  audience: string; author: string; writable: boolean;
  /** Stable identity of a stored assignment verified by access() on every call. */
  binding?: string;
};
export type Access = (session: Session, role?: string, query?: Query) => Scope | null | Promise<Scope | null>;
export type WorkspaceFiles = {
  initialize(defaults: Record<string, string>): Promise<void>;
  read(path: string): Promise<{body: string; revision: string}>;
  save(input: {path: string; parent: string | null; body: string}): Promise<{body: string; revision: string}>;
};

export type KnowledgeCaller =
  | { kind: "dashboard"; mode: "local" | "private" }
  | { kind: "agent"; session: Session; author: string; audience: string; role?: string; query?: Query };

export type KnowledgeSource = {
  /** Optional recovery for a live view. Run only on an explicit authorized read. */
  recover?(read:(id:string)=>Promise<import("eve/events").SessionView | undefined>): Promise<void>;
  /** Include this source as optional support material in exports from the named folder. */
  archiveSupportFor?: string;
  workspacePath?: string;
  explorer?: WorkspaceResource["explorer"];
  collection?: WorkspaceResource["collection"];
  /** Single role note. Sandbox reads only, updates use the document revision. */
  lesson?: true;
  /** Limit writes to a revision-checked document. Agent editing also requires an explicit role. */
  document?: { file: string; maxLength: number; inExplorer?: boolean; writerRoles?: readonly string[] };
  id: string;
  label: string;
  audience?: string;
  access(caller: KnowledgeCaller): "read" | "write" | null;
  // Resolve only after authorization. Snapshots can never accept local edits.
  open(caller?: KnowledgeCaller): KnowledgeStorage | Promise<KnowledgeStorage>;
};
type KnowledgeStorage =
  | { kind: "local"; root: string; fixed?: string[] }
  /** Authorize at open. Load a single named file only when explicitly requested. */
  | { kind: "on-demand"; paths: readonly string[]; scope: string; read(path: string): Promise<string> }
  | { kind: "snapshot"; paths?: string[]; root: string; revision: string; syncedAt: string; stale?: boolean };

export type ResolveConversation = (agent: string, session: string) =>
  Promise<{ conversationId: string; readOnly?: boolean } | undefined>;

export type ResourceReader = WorkspaceResource & {
  available?: () => boolean;
  read: (resolve?: ResolveConversation) => Promise<ResultTable>;
  /** Optional native reader for large tables. Apply filters before slicing. */
  query?: (query: ResultQuery, resolve: ResolveConversation) => Promise<ResultTable>;
};

function publicCollection(collection: WorkspaceResource["collection"]) {
  if (!collection) return;
  const { id, name, shared } = collection;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || !name.trim()) throw Error("Invalid collection");
  return { id, name, shared };
}

/** Project grants without opening a mount. Recheck effective writability when opening it. */
export function workspaceFolders(entry: Installation, mode: "local" | "private" = "local"): WorkspaceResource[] {
  return entry.sharedWorkspace?.knowledge?.flatMap(source => {
    if (source.document && !source.document.inExplorer) return [];
    const grant = source.access({ kind: "dashboard", mode });
    if (grant !== "read" && grant !== "write") return [];
    return [{
      id: "folder-" + source.id, folder: source.id, name: source.label,
      ...(source.workspacePath && { workspacePath: source.workspacePath }),
      ...(source.explorer && { explorer: source.explorer }),
      ...(source.document && { singleFile: source.document.file }),
      audience: source.audience ?? entry.sharedWorkspace!.label,
      actions: grant === "read" ? "Read only" : "Can edit local files", storage: "Files",
      collection: publicCollection(source.collection) ?? { id: "files", name: "Files" },
    }];
  }) ?? [];
}

export function workspaceResources(entries?: readonly ResourceReader[]): WorkspaceResource[] | undefined {
  const seen = new Set<string>();
  return entries?.flatMap(({ id, name, audience, actions, storage, highlights, available, collection, label }) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id)) throw Error("Invalid workspace resource");
    seen.add(id);
    return available && !available() ? [] : [{
      id, name, audience, actions, storage, highlights, label, collection: publicCollection(collection),
    }];
  });
}

export type Installation = {
  /** Build options affect the composed Eve host. Chat removal stays mount-specific. */
  build?: { workflow?: boolean; externalDependencies?: string[] };
  allowChatRemoval?: boolean;
  resources?: readonly ResourceReader[];
  skillBundles?: Agent["definition"]["skillBundles"];
  /** Public, configuration-only metadata for installation-specific channels and direct services. */
  integrations?: () => NonNullable<Agent["definition"]["integrations"]>;
  /** Live service tools available to the authenticated dashboard operator only. */
  connections?: NonNullable<Agent["providerTools"]> & {
    integration?: import("@melon/agent-contract").Integration;
    manage?: (input: import("./sessions/mcp-oauth").ConnectRequest) => Promise<import("./sessions/mcp-oauth").ConnectResult>;
    /** Lookup only. No live discovery or credentials needed to explain a past failure. */
    serviceForAction?: (name: string) => string | undefined;
  };
  agent: Agent;
  scheduleTool?: string;
  workspaceSchedules?: { adapter: string; audience: string };
  scheduling?: Agent["definition"]["scheduling"];
  results?: (sql: Query, files?: {
    list(directory: string): Promise<string[]>;
  }, resolveConversation?: ResolveConversation) => Promise<ResultTable[]>;
  status?: (sql: Query) => Promise<AgentStatus>;
  slack?: () => {
    team?: string;
    route: string;
    botToken?: string;
    signingSecret?: string;
    appToken?: string;
    users: string[] | "channel";
    /** Admit human members of this workspace while retaining the named schedule recipient. */
    workspaceMembers?: boolean;
    channels?: string[];
    /** Limit named users to listed channels as well as permitted DMs. */
    restrictChannels?: boolean;
    simulator?: string;
    dms?: boolean | "only";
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
    /** Resolve server-owned assignment attributes after authentication. Null refuses the session. */
    sessionContext?(auth: AuthResult, signal: AbortSignal, prior?: { id: string; query: Query }): Promise<Record<string, string> | null>;
    /** Recheck private session access before exposing even a title or a no-tool continuation. */
    authorizeSession?(sessionId: string, query: Query, signal: AbortSignal): Promise<boolean>;
    /** Checked on creation and dispatch of jobs that request an existing chat. */
    canContinueSchedule?(sessionId: string, query: Query, signal: AbortSignal): Promise<boolean>;
    ownerSchedules?: boolean;
    dashboardSession?(conversation: string): Promise<string | undefined>;
    /** Extra channel hooks. Dashboard chat and delegated conversations are handled by the host. */
    identify?(session: Session): string | undefined;
    describe?(address: string): ChannelConversation | undefined;
    assignment?(name: string, message: string, result: unknown): Assignment | undefined;
    /** Link a successful action to an item in this installation's authorized resource. */
    recordLink?(name: string, input: unknown, output: unknown): RecordLink | undefined;
    tool?(name: string, input: unknown, output: unknown): Pick<ToolInspection, "summary" | "request" | "result"> | undefined;
    participantText?(text: string): string | undefined;
  };
  /** Standard shared files and tables for an installed team. The installation authenticates callers. */
  teamWorkspace?: import("./workspace/team").TeamWorkspace;
  sharedWorkspace?: {
    /** Published definitions only. Never copy a member's working files or private notes here. */
    references?: { roster: string; agents: Record<string, string> };
    teamFiles?: import("./workspace/root").TeamFiles & {
      allow?(session: Extract<KnowledgeCaller, { kind: "agent" }>["session"]): boolean;
    };
    movedFolder?(folder: string, path: string): { folder: string; path: string } | undefined;
    /** Optional navigation hint for a missing working document. Never used for writes. */
    movedDocument?(path: string): { folder: string; path: string } | undefined;
    /** Shared installations may explicitly use one team database namespace. */
    databaseScope?: string | false;
    /** Operator-visible, read-only application data. Never mount the live database. */
    attachedDatabases?: readonly {
      id: string; label: string; folder: string;
      tables?: readonly DatabaseTable[];
      source(): string | undefined;
      fields: Record<string, readonly string[]>;
    }[];
    id: string; label: string; audience: string;
    knowledge?: readonly KnowledgeSource[];
    defaults?: () => Record<string, string>;
    document?: {file: string; label: string; hint: string; maxLength: number};
  };
  /** Opt in to persistent A2A and MCP conversations. Use a side-effect-free credential verifier. */
  delegation?: { authenticate: AuthFn<Request>; scheduleDescription?: string };
  authenticate?: AuthFn<Request>;
};

/** Share admission across chat, delegation and scheduled work. Never replace caller identity. */
export async function resolveSessionAuth(
  entry: Pick<Installation, "conversations">, auth: AuthResult, signal: AbortSignal,
  prior?: { id: string; query: Query },
): Promise<AuthResult | null> {
  const resolve = entry.conversations?.sessionContext;
  if (!resolve) return auth;
  try {
    const context = await resolve(auth, signal, prior);
    if (!context) return null;
    return { ...auth, attributes: { ...auth.attributes, ...context } };
  } catch {
    return null;
  }
}
