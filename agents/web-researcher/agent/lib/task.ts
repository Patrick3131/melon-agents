import { defineInstructions } from "eve/instructions";
import { researchPrompt } from "./prompt";

export default defineInstructions({
  content: researchPrompt(
    "Use read_file for saved results and /tmp for scripts and temporary data. Only this session’s files are available."),
});
