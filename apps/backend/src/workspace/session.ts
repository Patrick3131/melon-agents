import { mounted } from "./knowledge";
import { defineState } from "eve/context";
import { defineHook, type HookContext } from "eve/hooks";
import { documents, DocumentError, type DocumentGrant } from "./documents";

// Preserve the state key so existing sessions still enforce their original grant.
const working = defineState<{ scope: string; files?: unknown }>(
  "melon.working-copy",
  () => ({ scope: "" }),
);

export type WorkspaceResolver = (
  session: Pick<HookContext["session"], "id" | "auth" | "parent">,
) => Promise<DocumentGrant | null>;
export function workingScope(grant: DocumentGrant | null) {
  if (!grant) return "";
  const access = mounted(grant.knowledge).map(({ id, writable }) => [id, writable]);
  const key = JSON.stringify([grant.agent, grant.audience, ...access]);
  return grant.writable ? key : "read-only:" + key;
}

export function workspaceHooks(
  resolve: WorkspaceResolver,
  guides?: (agent: string) => Record<string, string>,
) {
  return defineHook({
    events: {
      async "turn.started"(_, ctx) {
        const grant = await resolve(ctx.session);
        const previous = working.get();
        const scope = workingScope(grant);
        if (previous.scope && previous.scope !== scope) {
          ctx.end("Workspace access changed. Start a new chat or Slack thread.");
          throw new DocumentError(403);
        }
        if (!grant) return;
        if (!previous.scope && grant.writable && guides) {
          await documents(async () => {
            const current = await resolve(ctx.session);
            return workingScope(current) === scope ? current : null;
          }).initialize(guides(grant.agent));
        }
        // The mount shadows legacy copies, including drafts. Leave them intact for recovery.
        if (!previous.scope || previous.files)
          working.update(() => ({ scope }));
      },
    },
  });
}
