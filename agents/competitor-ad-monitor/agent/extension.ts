import { workspaceHost, type WorkspaceHost } from "@melon/agent-runtime/extension";
import { defineExtension } from "eve/extension";
import type { HookContext } from "eve/hooks";
import type { ScheduleRequest } from "@melon/agent-runtime/schedule-tool";
import type { Manage, Results, Exploration } from "./lib/capabilities";
import { z } from "zod";

export type Session = Pick<HookContext["session"], "auth" | "parent">;
export function directChild(session: Session) {
  const parent = session.parent;
  return !!parent?.sessionId && parent.sessionId === parent.rootSessionId;
}
export type Host = {
  authorize(session: Pick<Session, "auth">): { digest?: string } | undefined;
  explore(session: Session, input: Exploration, signal: AbortSignal): Promise<unknown>;
  exportRuns(session: Session, input: Results): Promise<ReturnType<typeof import("./lib/dataset").dataset>>;
  focus(session: Session, body?: string, revision?: string | null): Promise<unknown>;
  manage(session: Session, input: Manage, signal: AbortSignal): Promise<unknown>;
  results(session: Session, input: Results): Promise<unknown>;
  schedule(session: Session, input: ScheduleRequest): Promise<unknown>;
};
export type Analyst = Pick<Host, "explore" | "exportRuns" | "results"> & {
  readFocus(session: Session): Promise<unknown>;
};
export default defineExtension({
  config: z.custom<Host & WorkspaceHost & { analyst: Analyst }>(
    (x) =>
      !!x &&
      typeof x === "object" &&
      workspaceHost.safeParse(x).success &&
      "analyst" in x &&
      !!x.analyst &&
      typeof x.analyst === "object" &&
      ["readFocus", "explore", "exportRuns", "results"].every(
        (k) => typeof Reflect.get(x.analyst as object, k) === "function",
      ) &&
      ["authorize", "explore", "exportRuns", "focus", "manage", "results", "schedule"].every(
        (k) => typeof Reflect.get(x, k) === "function",
      ),
  ),
});
