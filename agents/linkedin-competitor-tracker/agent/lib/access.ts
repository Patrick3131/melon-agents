import tracker from "../extension";
import type { HookContext } from "eve/hooks";
import { installationScope, monitor } from "./monitor";

export function access(session: Pick<HookContext["session"], "auth" | "parent">) {
  const grant = tracker.config.authorize(session);
  if (!grant) return;
  const focus = tracker.config.focus(!grant.digest && !session.parent);
  return {
    ...grant,
    focus,
    db: monitor(tracker.config.sql, installationScope, focus.read),
  };
}
