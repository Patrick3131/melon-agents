import { defineDynamicSchedules, type ScheduleScopeContext, type ScheduleProvider, type DynamicSchedulesRunArgs } from "eve/schedules";
import { z } from "zod";

type Destination = { team?: string; user?: string; botToken?: string; simulator?: string };
type Job = { conversation?: string; task: string; team: string; user: string };

// One installation, one owner. A schedule never accepts a channel from the model.
export function ownerSchedules(options: {
  id: string;
  mount: string;
  clock: string;
  adapter: string;
  provider: ScheduleProvider;
  config: () => Destination;
  conversation?: (session: ScheduleScopeContext["session"]) => Promise<string>;
  canManage: (session: ScheduleScopeContext["session"]) => boolean;
  canRun: (authenticator: string, principal: string) => boolean;
  run: (context: DynamicSchedulesRunArgs<Job>, channel: string) => Promise<void>;
}) {
  return defineDynamicSchedules<{ task: string; mode?: "continue" | "new" }, Job>({
    id: options.id,
    description: "Run a private task once or on a recurring schedule for the installation owner.",
    tool: false,
    provider: options.provider,
    inputSchema: z.strictObject({ task: z.string().trim().min(1).max(2000), mode: z.enum(["continue", "new"]).optional() }),
    scope({ session, operation }) {
      const { team, user } = options.config();
      if (!team || !user) return null;
      const scope = [options.mount, team, user].join("/");
      if (session.schedule)
        return session.schedule.definition === options.clock && operation === "list" ? scope : null;
      const auth = session.auth.current;
      if (auth?.authenticator === "schedule-adapter" && auth.principalId === options.adapter)
        return auth.attributes.clock === "true" && operation !== "list" ? null : scope;
      return options.canManage(session) ? scope : null;
    },
    async preparePayload({ task, mode }, { session }) {
      const { team, user, botToken } = options.config();
      if (!team || !user || !botToken) throw Error("Configure owner DM delivery first.");
      if (mode === "continue") {
        if (!options.conversation) throw Error("This chat cannot be scheduled.");
        return { team, user, task, conversation: await options.conversation(session) };
      }
      return { team, user, task };
    },
    async auth({ principal, payload, schedule }) {
      const { team, user, botToken } = options.config();
      if (!botToken || team !== payload.team || user !== payload.user ||
          !options.canRun(principal.authenticator, principal.principalId)) {
        await schedule.disable();
        return null;
      }
      const { simulator } = options.config();
      const response = await fetch((simulator ?? "https://slack.com/api/") + "conversations.open", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { authorization: "Bearer " + botToken },
        body: new URLSearchParams({ users: user }),
      });
      const result = await response.json();
      if (!result.ok || !/^D[A-Z0-9]+$/.test(result.channel?.id ?? ""))
        throw Error("Cannot open the owner DM. Check the Slack im:write scope.");
      return { attributes: {
        melonMount: options.mount, team_id: team, user_id: user,
        ownerSchedule: "true", channel_id: result.channel.id,
      } };
    },
    async run(ctx) {
      const channel = ctx.auth.attributes.channel_id;
      if (typeof channel !== "string" || !/^D[A-Z0-9]+$/.test(channel)) throw Error("Missing authorized DM");
      await options.run(ctx, channel);
    },
  });
}
