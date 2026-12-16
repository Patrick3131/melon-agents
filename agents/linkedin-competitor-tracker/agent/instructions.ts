import { defineDynamic, defineInstructions } from "eve/instructions";
import { access } from "./lib/access";
import { instructions } from "./lib/prompt";
export default defineDynamic((ctx) =>
  access(ctx.session) ? defineInstructions({ content: instructions }) : null,
);
