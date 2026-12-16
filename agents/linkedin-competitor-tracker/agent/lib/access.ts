import tracker from "../extension";
import type { HookContext } from "eve/hooks";
import { installationScope, monitor } from "./monitor";

type Session = Pick<HookContext["session"], "auth" | "parent">;

export function access(session: Session) {
  const grant = tracker.config.authorize(session);
  if (!grant) return;
  const focus = tracker.config.focus(!grant.digest && !grant.report && !session.parent);
  return {
    ...grant,
    focus,
    db: monitor(tracker.config.sql, installationScope, focus.read),
  };
}

export function coordinatorAccess(session: Session) {
  const grant = access(session);
  return grant && !session.parent && !grant.digest && !grant.report ? grant : undefined;
}

export function analystAccess(session: Session) {
  const grant = access(session);
  return grant && session.parent && !grant.digest && !grant.report ? grant : undefined;
}
