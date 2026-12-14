import { defineAgent } from "eve";
import { model } from "@melon/agent-runtime";
export default defineAgent({
  description: "Review cited brand evidence for a partnership.",
  model,
  tool: false,
  defaultTools: false,
});
