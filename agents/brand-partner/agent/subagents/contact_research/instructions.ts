import { defineInstructions } from "eve/instructions";
import { specialistPrompt } from "../../lib/prompt";
export default defineInstructions({ content: specialistPrompt("contact") });
