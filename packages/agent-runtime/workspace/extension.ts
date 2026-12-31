import { defineHook, type HookDefinition } from "eve/hooks";
import { defineDynamic } from "eve/tools";
import { defineDynamic as dynamicInstructions, defineInstructions } from "eve/instructions";
import type { KnowledgeCaller } from "../host";
import { z } from "zod";

export type WorkspaceHost = {
  forRole?(role: string): WorkspaceHost;
  lesson?(session: Extract<KnowledgeCaller, {kind:"agent"}>["session"]): Promise<string | null>;
  files: Parameters<typeof defineDynamic>[0];
  hooks: HookDefinition<"turn.started">;
};

export const workspaceHost = z.custom<WorkspaceHost>(host =>
  !!host && typeof host === "object" && "files" in host && typeof host.files === "function" &&
  "hooks" in host && !!host.hooks,
);

// Eve binds the extension config per mount. Resolve it only inside callbacks.
export function workspaceBindings(host: () => WorkspaceHost, role?: string, mount?: string) {
  // Role comes from the registered specialist module, never from a message or the model.
  const current = () => {
    const value = host();
    if (!role) return value;
    if (!value.forRole) throw Error("Workspace host lacks role bindings");
    return value.forRole(role);
  };
  return {
    files: defineDynamic(ctx => current().files(ctx)),
    lessons: dynamicInstructions(async ctx => {
      if (!ctx.turn || (mount && ctx.session.auth.current?.attributes.melonMount !== mount)) return null;
      const content = await ctx.memo(["role-lesson", role ?? "coordinator", ctx.turn.id],
        async () => current().lesson?.(ctx.session) ?? null);
      return content ? defineInstructions({ role: "user", content }) : null;
    }),
    hooks: defineHook({
      events: {
        "turn.started": (event, ctx) => current().hooks.events["turn.started"]!(event, ctx),
      },
    }),
  };
}
