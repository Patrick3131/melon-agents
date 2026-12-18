import { defineDynamic } from "eve/skills";
import { access } from "../lib/access";
import { analysis } from "../lib/analysis";
export default defineDynamic(({ session }) => (access(session, true) ? analysis("coordinator") : null));
