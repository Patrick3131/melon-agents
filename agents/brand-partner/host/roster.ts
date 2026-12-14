import { join } from "node:path";
import { z } from "zod";
import {
  slug,
  type RosterScope,
} from "@melon/brand-partner/roster";
import { partnershipConfig } from "./config";

type Actor = {
  authenticator: string;
  principalId: string;
  attributes: Record<string, unknown>;
};
export function rosterScope(caller?: Actor | null): RosterScope {
  const { team, users, channels, editors, lists } = partnershipConfig();
  const user = String(caller?.attributes.user_id ?? "");
  const channel = String(caller?.attributes.channel_id ?? "");
  const dm = channel.startsWith("D");
  if (
    !team ||
    !/^T[A-Z0-9]+$/.test(team) ||
    caller?.authenticator !== "slack-webhook" ||
    caller.principalId !== "slack:" + team + ":" + user ||
    !users.includes(user) ||
    (!dm && !channels.includes(channel))
  )
    throw new Error("Unapproved roster context");
  const grants = z.record(z.string(), z.array(slug)).parse(JSON.parse(lists));
  return {
    actor: user,
    editor: dm && editors.includes(user),
    lists: grants[dm ? user : channel] ?? [],
    root: join(partnershipConfig().directory, "partner-workspace", team),
  };
}
