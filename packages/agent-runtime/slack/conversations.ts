import type { Installation } from "../host";

export function slackConversations(
  config: () => {
    team?: string;
    notify?: string;
    users: string[] | "channel";
    channels?: string[];
    dms?: boolean | "only";
  },
  mount: string,
): NonNullable<Installation["conversations"]> {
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
      const match = /^(T[A-Z0-9]+)\/([CDG][A-Z0-9]+)\/(\d{10}\.\d{1,9})\/([UW][A-Z0-9]+)$/.exec(
        address,
      );
      if (!match) return;
      const [, team, channel, thread, user] = match;
      const dm = channel!.startsWith("D");
      if (
        team !== cfg.team ||
        (dm ? cfg.dms === false : cfg.dms === "only") ||
        (cfg.users !== "channel" && !cfg.users.includes(user!)) ||
        (dm
          ? cfg.users === "channel" || cfg.users.length !== 1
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
  };
}

export function scheduledAddress(team: string, channel: string) {
  return ["scheduled", team, channel].join("/");
}
