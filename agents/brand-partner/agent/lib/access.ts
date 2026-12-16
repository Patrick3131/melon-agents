import type { HookContext } from "eve/hooks";
import { isAssessment } from "@melon/agent-runtime";

export function partnerSession(session: Pick<HookContext["session"], "auth" | "id" | "parent">) {
  const caller = session.auth.current;
  if (isAssessment(session)) return false;
  if (!caller) return true;
  if (caller.authenticator === "slack-webhook") return caller.attributes.melonMount === "partner";
  return caller.authenticator === "partner" || (caller.authenticator === "workbench-operator" && caller.attributes.melonMount === "partner");
}
