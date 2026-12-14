import { defineHook, type HookDefinition } from "eve/hooks";
import { defineDynamic } from "eve/tools";
import { z } from "zod";

export type WorkspaceHost = {
  files: Parameters<typeof defineDynamic>[0];
  hooks: HookDefinition<"turn.started" | "call.settled">;
};

export const workspaceHost = z.custom<WorkspaceHost>(host =>
  !!host && typeof host === "object" && "files" in host && typeof host.files === "function" &&
  "hooks" in host && !!host.hooks,
);

// Eve binds the extension config per mount. Resolve it only inside callbacks.
export function workspaceBindings(host: () => WorkspaceHost) {
  return {
    files: defineDynamic(ctx => host().files(ctx)),
    hooks: defineHook({
      events: {
        "turn.started": (event, ctx) => host().hooks.events["turn.started"]!(event, ctx),
        "call.settled": (event, ctx) => host().hooks.events["call.settled"]!(event, ctx),
      },
    }),
  };
}
