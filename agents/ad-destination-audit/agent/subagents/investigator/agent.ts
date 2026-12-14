import { defineAgent } from "eve";
import { model } from "@melon/agent-runtime";

export default defineAgent({
  model,
  tool: false,
  defaultTools: false,
  description:
    "Investigate assigned ad destinations, verify offer terms and save findings with target-specific receipts.",
});
