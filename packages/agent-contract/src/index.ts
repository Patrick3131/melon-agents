import { z } from "zod";
export { canPersistUrl, redact } from "./redact.js";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type FieldSchema = Record<string, unknown>;
export interface Capability {
  name: string;
  description: string;
  schema?: FieldSchema;
  /** Public attribution only. Missing means the caller was not published. */
  roleIds?: string[];
}
export interface AgentRole {
  kind?: "lead" | "delegate" | "agent";
  id: string;
  name: string;
  activation: string;
  description: string;
  scope?: string;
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

export interface Definition {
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
  execute(input: Record<string, unknown>): Promise<Json>;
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
  actor?: ExecutionActor;
  instructions: string;
  input: Json;
  tools: AgentTool[];
  outputSchema: FieldSchema;
  submissionFeedback?(answer: Json): string | undefined;
}) => Promise<Json>;
export interface RunContext {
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
