import { workspaceBindings } from "@melon/agent-runtime/extension";
import extension from "../extension";
export const { files, hooks } = workspaceBindings(() => extension.config, "ad_analyst");
