import { slackConversations } from "@melon/agent-runtime/slack";
import { slackMember } from "./roster";
import { partnershipConfig } from "./config";
import type { Access } from "@melon/agent-runtime/host";

export const sharedWorkspace = {
  id: "shared",
  label: "Brand Partnerships · Shared files",
  audience: "agency",
};

export const access: Access = session => {
  const caller = session.auth.current;
  if (!caller) return null;
  if (caller.authenticator === "workbench-resume") {
    const address = String(caller.attributes.address);
    if (!slackConversations(partnershipConfig).describe(address)) return null;
    return { audience: sharedWorkspace.audience, author: "local-operator", writable: true };
  }
  if (caller.authenticator === "slack-webhook") {
    const { user } = slackMember(caller);
    return {
      audience: sharedWorkspace.audience,
      author: (session.parent ? "specialist/" : "coordinator/") + user,
      writable: true,
    };
  }
  if (caller.authenticator !== "partner" || typeof caller.attributes.partnerRun !== "string") return null;
  return { run: caller.attributes.partnerRun, owner: caller.principalId };
};
