import { workspaceHooks, type WorkspaceResolver } from "./session";
import { workspaceGuides } from "./guides";
import type { WorkspaceHost } from "@melon/agent-runtime/extension";
import hooks from "../../agent/hooks/files";
import { roleGrant, workspaceGrant } from "./access";
import { fileResolver } from "./tools";
import { lessonContext } from "./lessons";

const notes = roleGrant(undefined, true);
export const workspaceHost: WorkspaceHost = {
  files: fileResolver(workspaceGrant, notes), hooks,
  lesson: session => lessonContext(notes, session),
  forRole(role) {
    const resolve = roleGrant(role);
    const notes = roleGrant(role, true);
    return {
      files: fileResolver(resolve, notes),
      hooks: workspaceHooks(resolve, workspaceGuides),
      lesson: session => lessonContext(notes, session),
    };
  },
};

// A specialist may share documents while its siblings have only private scratch.
// Bind that resolver only to the specialist's own Eve files and turn hook.
export function scopedWorkspaceHost(resolve: WorkspaceResolver): WorkspaceHost {
  return { files: fileResolver(resolve), hooks: workspaceHooks(resolve, workspaceGuides) };
}
