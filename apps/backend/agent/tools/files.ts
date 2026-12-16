import { defineDynamic } from "eve/tools";
import { fileResolver } from "../../src/workspace/tools";
import { workspaceGrant } from "../../src/workspace/access";
export default defineDynamic(fileResolver(workspaceGrant));
