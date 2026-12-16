import {
  defineDynamicSchedules,
  type DynamicSchedulesRunArgs,
  type ScheduleScopeContext,
  type ScheduleProvider,
} from "eve/schedules";
import { z } from "zod";

type SlackConfig = {
  team?: string;
  notify?: string;
  channels: string[];
  botToken?: string;
  simulator?: string;
};

// Only channel members can create Slack reports. Recheck membership on each firing.
async function member(cfg: SlackConfig, channel: string, user: string) {
  if (!cfg.channels.includes(channel) || !cfg.botToken || !user) return false;
  let cursor = "";
  do {
    const response = await fetch((cfg.simulator ?? "https://slack.com/api/") + "conversations.members", {
      method: "POST",
      headers: { authorization: "Bearer " + cfg.botToken },
      body: new URLSearchParams({ channel, limit: "200", cursor }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await response.json();
    if (!data.ok) throw Error("Cannot verify Slack channel membership for a scheduled report.");
    if (data.members.includes(user)) return true;
    cursor = data.response_metadata?.next_cursor ?? "";
  } while (cursor);
  return false;
}

export type SlackOrigin = { team: string; channel: string; thread: string };

// Only a verified channel identity (including a dashboard continuation) can supply a thread.
export function slackOrigin(session: ScheduleScopeContext["session"], notify?: string): SlackOrigin | undefined {
  const auth = session.auth.current;
  if (!auth) return;
  const a = auth.attributes;
  const address = auth.authenticator === "slack-webhook"
    ? [a.team_id, a.channel_id, a.thread_ts, a.user_id].join("/")
    : auth.authenticator === "workbench-operator" ? String(a.address) : "";
  if (!address || address === "dashboard") return;
  const [team, channel, thread, user] = address.split("/");
  if (!team || channel !== notify || !/^\d{10}\.\d{1,9}$/.test(thread) || !user)
    throw Error("Schedule this one-time task in the configured notification channel.");
  return { team, channel, thread };
}

export async function allowedThread(config: SlackConfig, origin: SlackOrigin) {
  if (config.team !== origin.team || config.notify !== origin.channel ||
      !config.channels.includes(origin.channel) || !config.botToken) return false;
  // Validate the exact destination without reading messages or expanding Slack scopes.
  const url = new URL("chat.getPermalink", config.simulator ?? "https://slack.com/api/");
  url.search = new URLSearchParams({ channel: origin.channel, message_ts: origin.thread }).toString();
  const response = await fetch(url, {
    headers: { authorization: "Bearer " + config.botToken },
    signal: AbortSignal.timeout(10000), redirect: "error",
  });
  const result = await response.json();
  if (!result.ok && !["message_not_found", "channel_not_found", "not_in_channel", "channel_archived"].includes(result.error))
    throw Error("Unable to verify scheduled Slack thread.");
  return result.ok && result.channel === origin.channel;
}

type Payload = { task: string; notify: string; team: string; source: string; origin?: SlackOrigin };

export function slackSchedules(options: {
  id: string;
  description: string;
  mount: string;
  clock: string;
  adapter: string;
  provider: ScheduleProvider;
  config: () => SlackConfig;
  local: () => boolean;
  canManage: (session: ScheduleScopeContext["session"]) => boolean;
  run: (ctx: DynamicSchedulesRunArgs<Payload>) => Promise<void>;
}) {
  return defineDynamicSchedules<{ task: string }, Payload>({
    id: options.id,
    description: options.description,
    provider: options.provider,
    tool: false,
    inputSchema: z.object({ task: z.string().trim().min(1).max(2000) }).strict(),
    scope({ session, operation }) {
      const { team } = options.config();
      if (!team) return null;
      if (session.schedule)
        return session.schedule.definition === options.clock && operation === "list" ? team : null;
      const auth = session.auth.current;
      if (auth?.authenticator === "schedule-adapter" && auth.principalId === options.adapter)
        return auth.attributes.clock === "true" && operation !== "list" ? null : team;
      return options.canManage(session) ? team : null;
    },
    async preparePayload({ task }, { session, expression }) {
      const { notify, team } = options.config();
      const auth = session.auth.current;
      if (!team || !notify || !auth) throw Error("Configure Slack delivery first.");
      const source = String(auth.attributes.channel_id ?? "");
      if (
        auth.authenticator === "slack-webhook" &&
        !(await member(options.config(), source, String(auth.attributes.user_id)))
      )
        throw Error("Slack channel access required");
      const origin = expression.type === "cron" ? undefined : slackOrigin(session, notify);
      return { task, notify, team, source, ...(origin && { origin }) };
    },
    async auth({ principal, payload, schedule }) {
      const revoke = async () => {
        await schedule.disable();
        return null;
      };
      const { team, notify } = options.config();
      if (!notify || !team || team !== payload.team || notify !== payload.notify) return revoke();
      if (payload.origin && !(await allowedThread(options.config(), payload.origin))) return revoke();
      if (principal.authenticator === "workbench-operator") {
        if (principal.principalId !== "local-operator" || !options.local()) return revoke();
      } else {
        const prefix = "slack:" + team + ":";
        if (
          principal.authenticator !== "slack-webhook" ||
          !principal.principalId.startsWith(prefix) ||
          !(await member(options.config(), payload.source, principal.principalId.slice(prefix.length)))
        )
          return revoke();
      }
      return {
        attributes: { melonMount: options.mount, team_id: team, channel_id: notify, scheduledReport: "true" },
      };
    },
    run: options.run,
  });
}
