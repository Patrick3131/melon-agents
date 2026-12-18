import { defineInstructions } from "eve/instructions";
import { analystRole } from "../../lib/prompt";
export default defineInstructions({ content: analystRole.systemInstructions });
