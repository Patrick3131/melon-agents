import { defineTool } from "eve/tools";
import type { ScheduleClient } from "eve/schedules";
import { z } from "zod";

// Match Eve's ScheduleTiming. Use a single interface for named Eve tasks and
// predefined operations whose owning service already manages timing.
const timezone = z.string().trim().min(1).optional();
export const scheduleExpression = z.discriminatedUnion("type", [
  z.object({ type: z.literal("cron"), cron: z.string().trim().min(1), timezone }).strict(),
  z
    .object({ type: z.literal("single"), at: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/), timezone })
    .strict(),
]);
const timing = z.discriminatedUnion("type", [
  ...scheduleExpression.options,
  z.object({ type: z.literal("delay"), minutes: z.number().int().positive() }).strict(),
]);

const input = z
  .object({
    action: z.enum(["list", "create", "update", "pause", "resume", "remove"]),
    target: z.string(),
    expression: timing.optional(),
    name: z.string().trim().min(1).optional(),
    task: z.string().trim().min(1).optional(),
    cursor: z.string().optional(),
  })
  .strict();
export type ScheduleRequest = z.infer<typeof input> & { mode?: "continue" | "new" };

export function scheduleCapability<const T extends string>(targets: Record<T, string>) {
  return {
    description: [
      "Schedule future work. Choose a target and action.",
      ...Object.entries(targets).map(([name, description]) => name + ": " + description),
      "Create and update require expression: single (at YYYY-MM-DDTHH:mm in an IANA timezone), delay (minutes from now), or cron (five fields and timezone).",
      "List before changing a task. Use its unique name for update, pause, resume or remove. Update changes timing only.",
    ].join(" "),
    inputSchema: input.extend({ target: z.enum(Object.keys(targets) as T[]) }),
  };
}

export async function scheduleTask(
  client: ScheduleClient<{ task: string; mode?: "continue" | "new" }>,
  { action, name, task, expression, cursor, mode }: ScheduleRequest,
  defaultZone = "UTC",
) {
  if (expression && expression.type !== "delay" && !expression.timezone) {
    expression = { ...expression, timezone: defaultZone };
  }
  if (action === "list") return client.list({ cursor });
  if (!name) throw Error("Provide a task name.");
  if (action === "create") {
    if (!expression || !task) throw Error("Provide task instructions and timing.");
    return client.create({ name, expression, payload: { task, ...(mode && { mode }) } });
  }
  if (task) throw Error("Only timing can be changed. Create a new task to change instructions.");
  if (action === "update") {
    if (!expression) throw Error("Provide the new timing.");
    return client.update(name, { expression });
  }
  if (action === "remove") return { removed: await client.delete(name) };
  return action === "pause" ? client.disable(name) : client.enable(name);
}

// Host bindings are resolved inside execute so Eve's session and scope checks apply.
export function agentScheduleTool<T extends string>(
  capability: ReturnType<typeof scheduleCapability<T>>,
  resolve: (
    session: import("eve/hooks").HookContext["session"],
  ) => Record<T, (request: ScheduleRequest) => Promise<unknown>>,
) {
  return defineTool({
    ...capability,
    async execute(input, ctx) {
      if (ctx.session.parent) throw Error("Access denied");
      return resolve(ctx.session)[input.target](input);
    },
  });
}
