import { scopedTools } from "../../src/workspace/tools";
import { workspaceGrant } from "../../src/workspace/access";
export default scopedTools(workspaceGrant);
