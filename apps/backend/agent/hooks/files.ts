import { mountedName } from "@melon/agent-contract/eve";
import { installations } from "../../src/installation";
import { workspaceGuides } from "../../src/workspace/guides";
import { workspaceHooks } from "../../src/workspace/sync";
import { workspaceGrant } from "../../src/workspace/access";
export default workspaceHooks(
  workspaceGrant,
  installations.flatMap(entry => entry.delegates?.map(name => mountedName(entry.agent.eve?.mount, name)) ?? []),
  workspaceGuides,
);
