import { defineDynamic, defineTool, offloadContent } from "eve/tools";
import { discovery } from "../../../lib/discovery";

export default defineDynamic(ctx => {
  const actions = discovery("contact", ctx);
  if (!actions) return null;
  return Object.fromEntries(actions.map(({ name, ...action }) =>
    [name, defineTool({ ...action, toModelOutput: offloadContent({ fallback: "summary" }) })],
  ));
});
