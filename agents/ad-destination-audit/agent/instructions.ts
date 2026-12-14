import { defineDynamic } from "eve/instructions";
import { assessmentInstructions, isAssessment } from "@melon/agent-runtime";

export default defineDynamic(ctx =>
  isAssessment(ctx.session) ? assessmentInstructions(ctx) : null,
);
