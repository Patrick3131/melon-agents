import type { WorkspaceHost } from "@melon/agent-runtime/extension";
import hooks from "../../agent/hooks/files";
import { workspaceGrant } from "./access";
import { fileResolver } from "./tools";

export const workspaceHost = { files: fileResolver(workspaceGrant), hooks } satisfies WorkspaceHost;
