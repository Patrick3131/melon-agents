import type { ScheduleClient } from "eve/schedules";
import type { Readiness } from "./lib/monitoring";
import type { HookContext } from "eve/hooks";
import { defineExtension } from "eve/extension";
import type { Query } from "@melon/agent-runtime/host";
import { z } from "zod";
export type Host = {
  sql: Query;
  reports: () => Promise<ScheduleClient<{ task: string }>>;
  focus: (writable: boolean) => {
    read(): Promise<{ body: string; revision: string }>;
    update(body: string, revision: string): Promise<{ body: string; revision: string }>;
  };
  authorize: (session: Pick<HookContext["session"], "auth">) =>
    | (Readiness & { digest?: string; report?: boolean })
    | undefined;
};
export default defineExtension({
  config: z.custom<Host>(
    (x) =>
      !!x &&
      typeof x === "object" &&
      typeof Reflect.get(x, "reports") === "function" &&
      typeof Reflect.get(x, "focus") === "function" &&
      typeof Reflect.get(x, "sql") === "function" &&
      typeof Reflect.get(x, "authorize") === "function",
  ),
});
