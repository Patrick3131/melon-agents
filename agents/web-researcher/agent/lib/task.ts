import { defineInstructions } from "eve/instructions";
import { researchPrompt } from "./prompt";

export default defineInstructions({
  content: researchPrompt("user",
    "Use read_file for large tool results saved in this session. You have no access to shared documents."),
});
