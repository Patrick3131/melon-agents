import { defineInstructions } from "eve/instructions";
import { evidence } from "../../agent/lib/prompt";

// This isolated fixture has no workspace, collector or delegation tools.
export default defineInstructions({
  content: "Help the team decide what to monitor and what to test using only the supplied evidence. " + evidence,
});
