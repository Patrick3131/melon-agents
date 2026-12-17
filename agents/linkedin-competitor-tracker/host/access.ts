import type { HookContext } from "eve/hooks";
import { trackerConfig } from "../config";

// Transport-specific checks end here. An authorized connection never supplies a storage key.
export function authorize(session: Pick<HookContext["session"], "auth">) {
  const auth = session.auth.current;
  if (!auth) return;
  const cfg = trackerConfig();
  const a = auth.attributes;
  const grant = { enabled: cfg.enabled, notificationChannel: cfg.notify };
  if (a.scheduledReport === "true" && a.melonMount === "tracker" && cfg.notify &&
      a.channel_id === cfg.notify && a.team_id === cfg.team) return { ...grant, report: true };
  if (auth.authenticator === "workbench-operator" && auth.principalId === "local-operator" &&
      a.melonMount === "tracker") {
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
  if (auth.authenticator === "tracker-digest") {
    if (channel === cfg.notify && typeof a.run === "string" && a.run)
      return { ...grant, digest: a.run };
    return;
  }
  const user = String(a.user_id ?? "");
  if (
    auth.authenticator === "slack-webhook" &&
    a.melonMount === "tracker" &&
    user &&
    auth.principalId === "slack:" + cfg.team + ":" + user
  )
    return grant;
}
