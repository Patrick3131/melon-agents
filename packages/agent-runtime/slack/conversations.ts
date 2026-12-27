import type { Installation } from "../host";

type SlackAudience = {
  users: string[] | "channel";
  workspaceMembers?: boolean;
};

export function slackUserAllowed(config: SlackAudience, user?: string) {
  if (!user) return false;
  return config.users === "channel" || (config.workspaceMembers
    ? /^[UW][A-Z0-9]+$/.test(user)
    : config.users.includes(user));
}

export function slackConversations(
  config: () => SlackAudience & {
    team?: string;
    notify?: string;
    channels?: string[];
    dms?: boolean | "only";
  },
  mount: string,
) {
  return {
    identify(session) {
      const caller = session.auth.current;
      if (caller?.authenticator !== "slack-webhook") return;
      if (caller.attributes.melonMount !== mount) return;
      const { team_id, channel_id, thread_ts, user_id } = caller.attributes;
      if (caller.principalId !== `slack:${team_id}:${user_id}`) return;
      return [team_id, channel_id, thread_ts, user_id].join("/");
    },
    describe(address) {
      const cfg = config();
      if (cfg.dms !== "only" && cfg.team && cfg.notify && cfg.channels?.includes(cfg.notify) &&
          address === scheduledAddress(cfg.team, cfg.notify))
        return { source: "Slack", label: "Scheduled", scheduled: true };
      const owner = /^scheduled-owner\/(T[A-Z0-9]+)\/(D[A-Z0-9]+)\/([UW][A-Z0-9]+)$/.exec(address);
      if (owner && cfg.dms !== false && cfg.team === owner[1] && cfg.users !== "channel" &&
          cfg.users.length === 1 && cfg.users[0] === owner[3])
        return { source: "Slack", label: "Scheduled DM", scheduled: true };
      const match = /^(T[A-Z0-9]+)\/([CDG][A-Z0-9]+)\/(\d{10}\.\d{1,9})\/([UW][A-Z0-9]+)$/.exec(
        address,
      );
      if (!match) return;
      const [, team, channel, thread, user] = match;
      const dm = channel!.startsWith("D");
      if (
        team !== cfg.team ||
        (dm ? cfg.dms === false : cfg.dms === "only") ||
        !slackUserAllowed(cfg, user) ||
        (dm
          ? cfg.users === "channel" || (!cfg.workspaceMembers && cfg.users.length !== 1)
          : cfg.channels !== undefined && !cfg.channels.includes(channel!))
      )
        return;
      return {
        source: "Slack",
        label: dm ? "Slack DM" : "Slack channel",
        externalUrl: `https://app.slack.com/client/${team}/${channel}/thread/${channel}-${thread}`,
      };
    },
    participantText(text) {
      return /<content>\s*([\s\S]*?)\s*<\/content>\s*<\/slack_message>\s*$/
        .exec(text)?.[1]
        ?.replace(/^<@[A-Z0-9]+>\s*/, "");
    },
  } satisfies NonNullable<Installation["conversations"]>;
}

export function ownerReportAddress(team: string, dm: string, user: string) {
  return ["scheduled-owner", team, dm, user].join("/");
}

export function scheduledAddress(team: string, channel: string) {
  return ["scheduled", team, channel].join("/");
}
