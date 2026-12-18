import { defineDynamic } from "eve/skills";
import { analystAccess } from "../../../lib/access";
import { analysis } from "../../../lib/analysis";
export default defineDynamic(({ session }) => (analystAccess(session) ? analysis("ad_analyst") : null));
