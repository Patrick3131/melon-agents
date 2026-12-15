import { defineAgent } from "eve";
import { model, sessionHistory } from "@melon/agent-runtime";

export default defineAgent({
  experimental: { workflow: sessionHistory },
  model,
  tool: false,
  defaultTools: false,
  description:
    "Investigate assigned ad destinations, verify offer terms and save findings with target-specific receipts.",
});
