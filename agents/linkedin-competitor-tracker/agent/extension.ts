import type { HookContext } from "eve/hooks";
import { defineExtension } from "eve/extension";
import type { Query } from "@melon/agent-runtime/host";
import { z } from "zod";
export type Host = {
  sql: Query;
  focus: (writable: boolean) => {
    read(): Promise<{ body: string; revision: string }>;
    update(body: string, revision: string): Promise<{ body: string; revision: string }>;
  };
  authorize: (session: Pick<HookContext["session"], "auth">) =>
    | {
        digest?: string;
        enabled: boolean;
        notificationChannel?: string;
      }
    | undefined;
};
export default defineExtension({
  config: z.custom<Host>(
    (x) =>
      !!x &&
      typeof x === "object" &&
      typeof Reflect.get(x, "focus") === "function" &&
      typeof Reflect.get(x, "sql") === "function" &&
      typeof Reflect.get(x, "authorize") === "function",
  ),
});
