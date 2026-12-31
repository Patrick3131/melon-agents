import { workspaceHooks } from "./session";
import { workspaceGuides } from "./guides";
import type { WorkspaceHost } from "@melon/agent-runtime/extension";
import hooks from "../../agent/hooks/files";
import { roleGrant, workspaceGrant } from "./access";
import { fileResolver } from "./tools";
import { lessonContext } from "./lessons";

export const workspaceHost: WorkspaceHost = {
  files: fileResolver(workspaceGrant), hooks,
  lesson: session => lessonContext(workspaceGrant, session),
  forRole(role) {
    const resolve = roleGrant(role);
    return {
      files: fileResolver(resolve),
      hooks: workspaceHooks(resolve, workspaceGuides),
      lesson: session => lessonContext(resolve, session),
    };
  },
};
