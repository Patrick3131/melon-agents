import { rosterScope } from "./roster";
import { partnershipConfig } from "./config";
import type { Access } from "@melon/agent-runtime/host";

export function views(mode: string) {
  const cfg = partnershipConfig();
  const [user] = cfg.users;
  if (
    mode !== "local" ||
    !cfg.team ||
    !user ||
    cfg.users.length !== 1 ||
    cfg.editors.length !== 1 ||
    cfg.editors[0] !== user
  )
    return [];
  const prefix = "slack/" + cfg.team + "/";
  return [
    { id: "dm", label: "My Slack messages", audience: prefix + "dm/" + user },
    ...cfg.channels.map((c) => ({
      id: c,
      label: "Slack · " + c,
      audience: prefix + "channel/" + c,
    })),
  ];
}

export const access: Access = session => {
  const caller = session.auth.current;
  if (!caller) return null;
  const sessionId = session.id;
  const role = session.parent ? "specialist" : "coordinator";
  if (caller.authenticator === "slack-webhook") {
    const { actor } = rosterScope(caller);
    const channel = String(caller.attributes.channel_id);
    if (!/^[DCG][A-Z0-9]+$/.test(channel)) return null;
    const thread = String(caller.attributes.thread_ts ?? "");
    const audience = channel.startsWith("D")
      ? "dm/" + actor
      : "channel/" + channel;
    return {
      audience: "slack/" + partnershipConfig().team + "/" + audience,
      author: role + "/" + actor,
      // Activity attribution only. The channel or DM remains the audience.
      ...(/^\d{10}\.\d{1,9}$/.test(thread) && { runId: "thread/" + thread }),
      sessionId,
      writable: true,
    };
  }
  if (caller.authenticator !== "partner" || typeof caller.attributes.partnerRun !== "string") return null;
  return { run: caller.attributes.partnerRun, owner: caller.principalId };
};
