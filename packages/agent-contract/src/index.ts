import { z } from "zod";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type FieldSchema = Record<string, unknown>;
export interface Capability {
  name: string;
  description: string;
  schema?: FieldSchema;
  /** Public attribution only. Missing means the caller was not published. */
  roleIds?: string[];
  conditional?: boolean;
  /** Only fields that differ for a caller, including Eve's mounted runtime ID. */
  byRole?: Record<string, { name?: string; description?: string; schema?: FieldSchema }>;
}
export interface AgentRole {
  kind?: "lead" | "delegate" | "agent";
  id: string;
  name: string;
  activation: string;
  description: string;
  scope?: string;
  systemInstructions?: string;
  runtimeContext?: string;
  publicInstructions?: string;
}
export interface EntryPoint {
  channel: string;
  description: string;
  /** An implementation detail of the channel, outside the agent's tool set. */
  internalTool?: Capability;
}
export interface ToolCatalog {
  tools: Capability[];
  notices: string[];
}
export class PermanentError extends Error {}

// Only these public diagnostics can be attached to a failed item. Provider
// exceptions may contain credentials, request bodies or private URLs.
export const reviewReasons = {
  legacyBudget: "The previous runtime stopped this assessment at its token limit. Retry this destination.",
  configuration: "Configure the model provider and retry the review.",
  model: "The model request failed. Check provider availability and retry.",
  submission: "The model did not submit a valid assessment. Retry the review.",
  interrupted: "The workflow finished without a saved result. Retry this destination.",
  review: "The review failed. Check the activity log and retry.",
} as const;
export type ReviewFailure = keyof typeof reviewReasons;
export class ReviewError extends Error {
  constructor(readonly reason: ReviewFailure) {
    super(reviewReasons[reason]);
  }
}
export function reviewFailure(error: unknown): ReviewFailure {
  return error instanceof ReviewError ? error.reason : "review";
}

export interface AgentStatus {
  schedules?: { name: string; cron: string; timezone: string; next: number | null; last?: number }[];
  title: string;
  state: string;
  detail?: string;
  items: { label: string; href: string; description?: string }[];
}

export interface Definition {
  schedules?: { name: string; cron: string; timezone?: string }[];
  hasStatus?: boolean;
  conversation?: { field: string; placeholder: string };
  catalogNotice?: string;
  workspace?: boolean;
  phases?: { prepare?: string; run?: string; finish?: string };
  concurrency?: number;
  kind?: "agent" | "workflow";
  id: string;
  version: string;
  name: string;
  description: string;
  inputSchema: FieldSchema;
  outputSchema: FieldSchema;
  example: Json;
  entryPoints?: EntryPoint[];
  /** Agents that can only be used through their registered channel. */
  channelOnly?: { channel: string; examples: string[] };
  roles?: AgentRole[];
  capabilities?: Capability[];
  access?: { resource: string; actor: string; actions: string; scope: string; status: string }[];
  hasProviderTools?: boolean;
  instructions?: string;
  model?: string;
  skills?: string[];
  steps?: string[];
  delegation?: boolean;
  publicInstructions?: string;
  agentIds?: string[];
}
export interface Item {
  title?: string;
  description?: string;
  label: string;
  input: Json;
  expand?: boolean;
}
export interface AgentTool {
  name: string;
  description: string;
  inputSchema: FieldSchema;
  execute(input: Record<string, unknown>, child?: AssessWithTools): Promise<Json>;
}
// Parentage is explicit. A worker slot or repeated attempt is not a delegation.
export type ExecutionActor = {
  id: string;
  role: "lead" | "delegate" | "session" | "automatic" | "task";
  label: string;
  parentId?: string;
  objective?: string;
};
export type AssessWithTools = (request: {
  runtimeInstructions?: string;
  actor?: ExecutionActor;
  instructions: string;
  input: Json;
  tools: AgentTool[];
  outputSchema: FieldSchema;
  submissionFeedback?(answer: Json): string | undefined;
}, context?: RunContext) => Promise<Json>;
export interface RunContext {
  runId?: string;
  inspection?: Json;
  inspectPage?(key: string, fetch: () => Promise<Json>): Promise<Json>;
  isActive?(): Promise<boolean>;
  report(key: string, title: string, data: Json): Promise<void>;
  saveScreenshot?(key: string, imageBase64: string): Promise<string>;
  assessWithTools?: AssessWithTools;
}
// An agent can decide when to expand its work and commit individual results.
// Durable hosts and in-process callers expose the same capabilities.
export interface WorkHost {
  discover(): Promise<Item[]>;
  scope(id: string): RunContext;
  task(item: Item): RunContext;
  restored(item: Item): Promise<Json | undefined>;
  commit(item: Item, output: Json): Promise<Json>;
  checkpoint?(id: string, value?: Json): Promise<Json | undefined>;
}
export interface Agent {
  /** Bind this definition to the host Eve conversation. Overrides are public display data. */
  eve?: {
    /** Reviewed application system instruction paths to expose in the public catalog. */
    publicSystemPaths?: readonly string[];
    /** Eve mount filename. Public descriptors use local names within this mount. */
    mount?: string;
    lead?: Partial<Omit<AgentRole, "kind">>;
    /** Public descriptions keyed by Eve resolver slug, then by tool name. */
    dynamicTools?: Record<string, Record<string, { description: string; inputSchema: z.ZodType }>>;
    specialistTools?: Record<string, { description: string; inputSchema: unknown }>;
    subagents?: Record<string, Partial<Omit<AgentRole, "kind">>>;
  };
  previousVersion?(version: string): Agent | undefined;
  coordinate?(input: Json, host: WorkHost): Promise<void>;
  inspect?(input: Json, context: RunContext): Promise<Json>;
  progress?(input: Json): { unit: string; help: string; setupLabels: string[] };
  summarize?(result: Json): Json;
  // Same identity for a queued input, its verdict and its failure record.
  itemKey?(value: Json): string;
  failedItem?(input: Json, reason?: ReviewFailure): Json;
  definition: Definition;
  providerTools?(signal: AbortSignal): Promise<ToolCatalog>;
  validate(value: unknown): Json;
  prepare(input: Json): Item[];
  expand?(item: Item, context: RunContext): Promise<Item[]>;
  run(input: Json, context?: RunContext): Promise<Json>;
  finish(results: Json[]): Json;
}
export function defineAgent<I extends Json, O extends Json>(spec: {
  eve?: Agent["eve"];
  coordinate?: Agent["coordinate"];
  providerTools?: Agent["providerTools"];
  inspect?: Agent["inspect"];
  progress?: Agent["progress"];
  summarize?: Agent["summarize"];
  itemKey?: Agent["itemKey"];
  failedItem?: Agent["failedItem"];
  selectedModel?: () => string;
  meta: Omit<Definition, "inputSchema" | "outputSchema" | "example">;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  example: I;
  prepare?(input: I): Item[];
  tools?: AgentTool[];
  expand?(item: Item, context: RunContext): Promise<Item[]>;
  run?(input: Json, context?: RunContext): Promise<Json>;
  finish?(results: Json[]): O;
}): Agent {
  if (
    spec.meta.concurrency !== undefined &&
    (!Number.isSafeInteger(spec.meta.concurrency) || spec.meta.concurrency < 1)
  )
    throw new Error("Agent concurrency must be a positive integer.");
  if (!!spec.prepare !== !!spec.finish || (spec.expand && !spec.prepare))
    throw new Error("Batch agents need both prepare and finish.");
  if (spec.coordinate && !spec.itemKey) throw new Error("Coordinated work needs stable item keys.");
  if (!spec.run && !spec.meta.instructions) throw new Error("Provide run or model instructions.");
  return {
    eve: spec.eve,
    coordinate: spec.coordinate,
    providerTools: spec.providerTools,
    itemKey: spec.itemKey,
    failedItem: spec.failedItem,
    summarize: spec.summarize,
    inspect: spec.inspect,
    progress: spec.progress,
    definition: {
      ...(spec.providerTools && { hasProviderTools: true }),
      kind: "agent",
      ...(spec.tools && {
        capabilities: spec.tools.map(({ name, description, inputSchema }) => ({
          name,
          description,
          schema: inputSchema,
        })),
      }),
      ...spec.meta,
      get model() {
        return spec.selectedModel?.() ?? spec.meta.model;
      },
      example: spec.input.parse(spec.example),
      inputSchema: z.toJSONSchema(spec.input),
      outputSchema: z.toJSONSchema(spec.output),
    },
    validate: (value) => spec.input.parse(value),
    prepare: (value) => {
      const input = spec.input.parse(value);
      return spec.prepare ? spec.prepare(input) : [{ label: spec.meta.name, input }];
    },
    expand: spec.expand,
    async run(input, context) {
      if (spec.run) {
        const value = await spec.run(input, context);
        return spec.prepare ? value : spec.output.parse(value);
      }
      if (!context?.assessWithTools) throw new Error("A model is required.");
      return spec.output.parse(
        await context.assessWithTools({
          instructions: spec.meta.instructions!,
          input,
          tools: spec.tools ?? [],
          outputSchema: z.toJSONSchema(spec.output),
        }),
      );
    },
    finish(values) {
      if (spec.finish) return spec.output.parse(spec.finish(values));
      if (values.length !== 1) throw new Error("Expected one result for a single agent.");
      return values[0];
    },
  };
}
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

const secret =
  /password|authorization|cookie|secret|credential|(?:access|refresh)[_-]?token|api[_-]?key|^token$|signature/i;
export function canPersistUrl(value: string) {
  const url = URL.parse(value);
  return Boolean(url && !url.username && !url.password &&
    !Array.from(url.searchParams.keys()).some((key) => secret.test(key)));
}
export function redact(value: Json): Json {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        secret.test(key) ? "[redacted]" : redact(v),
      ]),
    );
  if (typeof value !== "string") return value;
  // A chat message can contain several links alongside ordinary prose.
  return value.replace(/https?:\/\/[^\s<>"']+/gi, match => {
    const url = URL.parse(match);
    if (!url) return match;
    const keys = [...url.searchParams.keys()].filter(key => secret.test(key));
    if (!url.username && !url.password && !keys.length) return match;
    url.username = "";
    url.password = "";
    for (const key of keys) url.searchParams.set(key, "[redacted]");
    return url.href;
  });
}

export * from "./inspection.ts";

export type ChannelConversation = {
  source: string;
  label: string;
  externalUrl?: string;
};
export type InspectedConversation = ChannelConversation & {
  control?: { action: "stop" | "resume"; turnId: string };
  workspaceView?: string;
  agentId: string;
  messages: { author: "participant" | "agent"; text: string }[];
  metrics: import("./inspection.ts").SessionMetrics;
  busy: boolean;
};
