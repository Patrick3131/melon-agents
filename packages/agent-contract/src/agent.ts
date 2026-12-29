import { z } from "zod";
import type { AgentRole, Definition, FieldSchema, Json, ToolCatalog } from "./catalog.ts";
import type { ReviewFailure } from "./errors.ts";

export interface Item {
  phase?: "prepare" | "run";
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
export interface AgentModels<Role extends string = string> {
  lead?: string;
  subagents: Partial<Record<Role, string>>;
}

export interface Agent {
  /** Bind this definition to the host Eve conversation. Overrides are public display data. */
  eve?: {
    /** Reviewed application system instruction paths to expose in the public catalog. */
    publicSystemPaths?: readonly string[];
    /** Roles with a host document mount. Resolver permissions still govern each invocation. */
    workspaceRoles?: readonly string[];
    /** Public roster for general workspace writes. Runtime grants may be narrower. */
    workspaceWriters?: readonly string[];
    /** Eve mount filename. Public descriptors use local names within this mount. */
    mount?: string;
    models?: AgentModels;
    lead?: Partial<Omit<AgentRole, "kind">>;
    /** Public descriptions keyed by Eve resolver slug, then by tool name. */
    dynamicTools?: Record<string, Record<string, { description: string; condition?: string; deferred?: boolean; inputSchema: unknown }>>;
    specialistTools?: Record<string, { description: string; condition?: string; deferred?: boolean; inputSchema: unknown; roleIds?: string[] }>;
    /** Mirror Eve's tool: false for specialists reachable only through a custom delegate. */
    subagents?: Record<string, Partial<Omit<AgentRole, "kind">> & { tool?: false }>;
  };
  previousVersion?(version: string): Agent | undefined;
  coordinate?(input: Json, host: WorkHost): Promise<void>;
  inspect?(input: Json, context: RunContext): Promise<Json>;
  progress?(input: Json): { unit: string; help: string; setupCount: number };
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
        return spec.eve?.models?.lead ?? spec.selectedModel?.() ?? spec.meta.model;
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
