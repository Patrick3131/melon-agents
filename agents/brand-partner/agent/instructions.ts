import { partnerSession } from "./lib/access";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { partnerInstructions } from "./lib/prompt";

export default defineDynamic(ctx =>
  !partnerSession(ctx.session) ? null : defineInstructions({ content: partnerInstructions }),
);
