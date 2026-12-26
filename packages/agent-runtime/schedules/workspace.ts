import { defineDynamicSchedules, type ScheduleScopeContext, type ScheduleProvider } from "eve/schedules";
import { z } from "zod";

type Job = { task: string; conversation?: string };
type Session = ScheduleScopeContext["session"];

// Separate from personal reminders. Scope and delivery cannot be selected by a model.
export function workspaceSchedules(options: {
  id: string;
  mount: string;
  clock: string;
  adapter: string;
  provider: ScheduleProvider;
  allow: (session: Session) => boolean;
  conversation: (session: Session) => Promise<string | undefined>;
  deliver: (input: Job & { occurrence: string; title: string }) => Promise<unknown>;
}) {
  return defineDynamicSchedules<{ task: string; mode?: "new" | "continue" }, Job>({
    id: options.id,
    description: "Independent work in this agent’s workspace.",
    tool: false,
    provider: options.provider,
    inputSchema: z.strictObject({ task: z.string().trim().min(1).max(2000), mode: z.enum(["new", "continue"]).optional() }),
    scope({ session, operation }) {
      const scope = options.mount + "/workspace";
      if (session.schedule) return session.schedule.definition === options.clock && operation === "list" ? scope : null;
      const caller = session.auth.current;
      if (caller?.authenticator === "schedule-adapter" && caller.principalId === options.adapter)
        return caller.attributes.clock === "true" && operation !== "list" ? null : scope;
      return options.allow(session) ? scope : null;
    },
    async preparePayload({ task, mode }, { session }) {
      if (mode !== "continue") return { task };
      const conversation = await options.conversation(session);
      if (!conversation) throw Error("Continuing requires a dashboard chat for this agent.");
      return { task, conversation };
    },
    async auth() {
      return { attributes: { melonMount: options.mount, workspace: "true" } };
    },
    async run({ payload, occurrence }) {
      await options.deliver({ ...payload, occurrence: occurrence.executionId, title: occurrence.displayName || occurrence.name });
    },
  });
}
