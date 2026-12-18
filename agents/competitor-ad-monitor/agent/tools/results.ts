import { defineDynamic, defineTool } from "eve/tools";
import { access } from "../lib/access";
import { readResults } from "../lib/results";
import { capabilities } from "../lib/capabilities";

const tool = defineTool({ ...capabilities.results, execute: readResults(access) });
export default defineDynamic(({ session }) => (access(session) ? tool : null));
