import { directChild, type Session } from "../agent/extension";
import type { HookContext } from "eve/hooks";
import { adwatchConfig } from "../config";

// Transport-specific checks end here. An authorized connection never supplies a storage key.
export function authorize(session: Pick<HookContext["session"], "auth">) {
  const auth = session.auth.current;
  if (!auth) return;
  const cfg = adwatchConfig();
  const a = auth.attributes;
  if (a.melonMount !== "adwatch") return;
  const grant = {
    enabled: cfg.enabled,
    notificationChannel: cfg.notify,
    digest: undefined as string | undefined,
  };
  if (
    auth.authenticator === "workbench-operator" &&
    auth.principalId === "local-operator" &&
    a.melonMount === "adwatch"
  ) {
    if (a.address === "dashboard") return grant;
    const [team, channel] = String(a.address).split("/");
    if (cfg.team && team === cfg.team && cfg.channels.includes(channel) && cfg.botToken && cfg.signingSecret)
      return grant;
    return;
  }
  const channel = String(a.channel_id ?? "");
  if (
    !cfg.team ||
    cfg.team !== a.team_id ||
    !cfg.channels.includes(channel) ||
    !cfg.botToken ||
    !cfg.signingSecret
  )
    return;
  if (auth.authenticator === "adwatch-digest") {
    if (channel === cfg.notify && typeof a.run === "string" && a.run) return { ...grant, digest: a.run };
    return;
  }
  const user = String(a.user_id ?? "");
  if (
    auth.authenticator === "slack-webhook" &&
    a.melonMount === "adwatch" &&
    user &&
    auth.principalId === "slack:" + cfg.team + ":" + user
  )
    return grant;
}

// The server's root file resolver and turn hook bind these grants on every call.
// Children keep private scratch, even when they inherit a valid Slack caller.
export function documentAccess(session: Session) {
  const grant = authorize(session);
  if (!grant || grant.digest || session.parent) return null;
  return {
    audience: workspaceAudience(),
    author: "coordinator/" + session.auth.current!.principalId,
    writable: true,
  };
}
export function workspaceAudience() {
  return "adwatch/" + (adwatchConfig().team || "local");
}

// Only the analyst registration receives this resolver. Eve supplies lineage,
// not a role name. Never infer analyst access in the global workspace resolver.
export async function analystDocuments(session: Session) {
  const grant = authorize(session);
  if (!directChild(session) || !grant || grant.digest) return null;
  return {
    agent: "competitor-ad-monitor",
    audience: workspaceAudience(),
    author: "analyst/" + session.auth.current!.principalId,
    writable: true,
  };
}
