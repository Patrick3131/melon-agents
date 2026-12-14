import { defineAgent } from "eve";
import { model } from "@melon/agent-runtime";
export default defineAgent({
  description: "Find a cited work email, LinkedIn profile or official route for creator partnerships.",
  model,
  tool: false,
  defaultTools: false,
});
