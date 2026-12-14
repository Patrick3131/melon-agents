import { defineDynamic, defineInstructions } from "eve/instructions";
import { isAssessment } from "@melon/agent-runtime";
import { partnerInstructions } from "./lib/prompt";

export default defineDynamic(ctx =>
  isAssessment(ctx.session) ? null : defineInstructions({ content: partnerInstructions }),
);
