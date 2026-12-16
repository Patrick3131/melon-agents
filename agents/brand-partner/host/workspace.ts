import { slackConversations } from "@melon/agent-runtime/slack";
import { slackMember } from "./roster";
import { partnershipConfig } from "./config";
import type { Access } from "@melon/agent-runtime/host";

const research = (team: string) => "slack/" + team + "/research";

export const teamView = "slack";

export function views(mode: string) {
  const cfg = partnershipConfig();
  if (mode !== "local" || !cfg.team || cfg.users.length !== 1) return [];
  return [{ id: teamView, label: "Shared Slack files", audience: research(cfg.team) }];
}

export const access: Access = session => {
  const caller = session.auth.current;
  if (!caller) return null;
  if (caller.authenticator === "workbench-resume") {
    const address = String(caller.attributes.address);
    if (!slackConversations(partnershipConfig).describe(address)) return null;
    return { audience: research(address.split("/")[0]!), author: "local-operator", writable: true };
  }
  if (caller.authenticator === "slack-webhook") {
    const { user, team } = slackMember(caller);
    return {
      audience: research(team),
      author: (session.parent ? "specialist/" : "coordinator/") + user,
      writable: true,
    };
  }
  if (caller.authenticator !== "partner" || typeof caller.attributes.partnerRun !== "string") return null;
  return { run: caller.attributes.partnerRun, owner: caller.principalId };
};
