import { defineExtension } from "eve/extension";
import type { HookContext } from "eve/hooks";
import { workspaceHost, type WorkspaceHost } from "@melon/agent-runtime/extension";
import type { RosterScope } from "./lib/roster";
import type { Query } from "@melon/agent-runtime/host";
import { z } from "zod";

export type Host = WorkspaceHost & {
  workspaceGrant(session: HookContext["session"]): Promise<{ agent: string; audience: string } | null>;
  rosterScope(caller: HookContext["session"]["auth"]["current"]): RosterScope;
  sql: Query;
};

// These callbacks are bound by the trusted server, never by a chat or tool input.
const services = z.custom<Host>(host =>
  !!host && typeof host === "object" && workspaceHost.safeParse(host).success &&
  ["workspaceGrant", "rosterScope", "sql"]
    .every(key => typeof Reflect.get(host, key) === "function"),
);
export default defineExtension({ config: services });
