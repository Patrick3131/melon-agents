import { defineDynamic } from "eve/tools";
import { researchToolsFor } from "@melon/agent-runtime/web-tools";
import { operator } from "../lib/access";

export const researchTools = () => researchToolsFor(operator);
export default defineDynamic(({ session }) => operator(session) ? researchTools() : null);
