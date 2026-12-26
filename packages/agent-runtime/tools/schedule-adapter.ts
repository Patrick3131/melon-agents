import { scheduleExpression } from "./schedule";
import { defineTool } from "eve/tools";
import { z } from "zod";
import type { ScheduleClient } from "eve/schedules";
import type { sqlSchedules } from "../schedules/provider";

export function scheduleAdapter<T>(
  name: string,
  connect: () => Promise<ScheduleClient<T>>,
  provider: ReturnType<typeof sqlSchedules>,
) {
  return defineTool({
    description: "Internal schedule adapter for authenticated workbench requests only.",
    deferred: true,
    availableInSubagents: false,
    inputSchema: z.discriminatedUnion("action", [
      z.object({ action: z.literal("tick") }),
      z.object({ action: z.literal("list"), cursor: z.string().optional() }),
      z.object({ action: z.enum(["disable", "enable", "delete"]), name: z.string(), scheduleId: z.string().min(1) }),
      z.object({
        action: z.literal("update"),
        name: z.string(),
        scheduleId: z.string().min(1),
        expression: scheduleExpression,
      }),
    ]),
    async execute(input, ctx) {
      const auth = ctx.session.auth.current;
      if (
        auth?.authenticator !== "schedule-adapter" ||
        auth.principalId !== name ||
        auth.attributes.clock !== String(input.action === "tick")
      )
        throw Error("Access denied");
      const client = await connect();
      if (input.action === "tick") {
        await provider.tick(() => client.list({ limit: 1 }));
        return { dispatched: true };
      }
      if (input.action === "list") return provider.dashboardList(() => client.list({ cursor: input.cursor }));
      return provider.editById<unknown>(input.scheduleId, async () => {
        if (input.action === "update") return client.update(input.name, { expression: input.expression });
        return client[input.action](input.name);
      });
    },
  });
}
