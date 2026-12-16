import { defineDynamic, type ToolContext } from "eve/tools";
import bash from "eve/tools/bash";
import read_file from "eve/tools/read_file";
import write_file from "eve/tools/write_file";
import edit_file from "eve/tools/edit_file";
import glob from "eve/tools/glob";
import grep from "eve/tools/grep";
import { withDocuments } from "@melon/agent-runtime/document-mount";
import { directoryFor } from "./documents";
import type { WorkspaceResolver } from "./session";

export const workspaceTools = {
  bash,
  read_file,
  write_file,
  edit_file,
  glob,
  grep,
};
type Session = Parameters<WorkspaceResolver>[0];
async function permission(resolve: WorkspaceResolver, session: Session) {
  const grant = await resolve(session);
  if (!grant) return null;
  const { agent, audience, author, writable } = grant;
  return {
    agent,
    audience,
    binding: JSON.stringify([agent, audience, author, writable]),
    writable,
  };
}

// A resolver can outlive a permission change. Check the same grant on both
// sides of a native operation before releasing its result, including Code Mode.
export async function checked<T>(
  resolve: WorkspaceResolver,
  session: Session,
  binding: string,
  signal: AbortSignal,
  operation: () => Promise<T>,
) {
  async function check() {
    signal.throwIfAborted();
    if ((await permission(resolve, session))?.binding !== binding)
      throw Error("Workspace access changed");
  }
  await check();
  try {
    return await operation();
  } finally {
    await check();
  }
}

export function scopedTools(resolve: WorkspaceResolver) {
  return defineDynamic(fileResolver(resolve));
}

export function fileResolver(
  resolve: WorkspaceResolver,
): Parameters<typeof defineDynamic>[0] {
  return async (ctx) => {
    const caller = ctx.session.auth.current;
    const grant = await ctx.memo(
      [
        "access",
        ctx.turn?.id ?? null,
        caller?.authenticator ?? null,
        caller?.issuer ?? null,
        caller?.principalType ?? null,
        caller?.principalId ?? null,
      ],
      () => permission(resolve, ctx.session),
    );
    if (!grant) return null;
    const tools = grant.writable ? workspaceTools : { read_file, glob, grep };
    return Object.fromEntries(
      Object.entries(tools).map(([name, tool]) => [
        name,
        {
          ...tool,
          execute(input: never, context: ToolContext) {
            return withDocuments(directoryFor(grant), () =>
              checked(
                resolve,
                context.session,
                grant.binding,
                context.abortSignal,
                async () => tool.execute(input, context),
              ),
            );
          },
        },
      ]),
    );
  };
}
