import { defineAgent } from "eve";
import { model } from "@melon/agent-runtime";
export default defineAgent({
  description: "Review cited creator evidence for a partnership.",
  model,
  tool: false,
  defaultTools: false,
});
