import { workspaceGuides } from "../../src/workspace/guides";
import { workspaceHooks } from "../../src/workspace/session";
import { workspaceGrant } from "../../src/workspace/access";

export default workspaceHooks(workspaceGrant, workspaceGuides);
