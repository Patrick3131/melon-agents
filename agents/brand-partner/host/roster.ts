import { join } from "node:path";
import { z } from "zod";
import {
  slug,
  type RosterScope,
} from "@melon/brand-partner/roster";
import { partnershipConfig } from "../config";

type Actor = {
  authenticator: string;
  principalId: string;
  attributes: Record<string, unknown>;
};
export function slackMember(caller?: Actor | null) {
  const config = partnershipConfig();
  const { team, users } = config;
  const user = String(caller?.attributes.user_id ?? "");
  const channel = String(caller?.attributes.channel_id ?? "");
  const dm = channel.startsWith("D");
  if (
    !team ||
    !/^T[A-Z0-9]+$/.test(team) ||
    caller?.authenticator !== "slack-webhook" ||
    caller.attributes.melonMount !== "partner" ||
    caller.attributes.team_id !== team ||
    caller.principalId !== "slack:" + team + ":" + user ||
    !users.includes(user) ||
    !/^[DCG][A-Z0-9]+$/.test(channel)
  )
    throw new Error("Unapproved Slack context");
  return { user, dm, channel, team, config };
}

export function rosterScope(caller?: Actor | null): RosterScope {
  const { user, dm, channel, team, config } = slackMember(caller);
  const { lists, directory } = config;
  const grants = z.record(z.string(), z.array(slug)).parse(JSON.parse(lists));
  return {
    lists: dm || config.channels.includes(channel) ? grants[dm ? user : channel] ?? [] : [],
    root: join(directory, "partner-workspace", team),
  };
}
