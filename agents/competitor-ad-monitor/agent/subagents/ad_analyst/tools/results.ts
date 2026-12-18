import { defineDynamic, defineTool } from "eve/tools";
import { analystAccess } from "../../../lib/access";
import { capabilities } from "../../../lib/capabilities";
import { readResults } from "../../../lib/results";

const results = defineTool({ ...capabilities.results, execute: readResults(analystAccess) });
export default defineDynamic(({ session }) => (analystAccess(session) ? { results } : null));
